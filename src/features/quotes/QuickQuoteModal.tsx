/*
 * Quick quote — a price for a phone caller, with no order behind it.
 *
 * The left column is the job (customer, level, Additional services, two pins,
 * optional times); the right column is the shared QuoteEditor. The operator
 * can read the price out, copy or print it for the caller as an estimate,
 * save it (a quick quote, its own lineage — each later save is the next
 * version), or hand it to the New consignment window. Handing over does not
 * save a quick quote: the order window saves the quote with the order.
 *
 * The customer is required, as on every order — there is no walk-in. A caller
 * who is not on file yet is added in place with "+ New customer".
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, ConfirmDialog, Modal } from '@/ui';
import { ApiError, api, type QuoteAddressPayload, type QuoteCalcDto, type QuoteAddressDto } from '@/lib/api';
import { fullStamp, toIsoOrUndefined } from '@/domain/mappers';
import { useToast } from '@/components/Toast';
import { REFERENCE_KEY, useServiceLevels } from '@/store/TasksProvider';
import { AddressField, type AddressValue } from '@/features/tasks/components/AddressAutocomplete';
import { ClientServicesField } from '@/features/tasks/components/ClientServicesField';
import { DateTimeField } from '@/features/tasks/components/DateTimeField';
import { ServiceLevelField } from '@/features/tasks/components/ServiceLevelField';
import { CustomerPicker, type PickedCustomer } from './components/CustomerPicker';
import { QuoteEditor, QuoteNote } from './components/QuoteEditor';
import { useQuoteDraft } from './useQuoteDraft';
import {
  EMPTY_INPUTS,
  draftFromStoredQuote,
  formValuesFromInputs,
  toSaveQuickPayload,
  type QuoteDraft,
  type QuoteHandoff,
  type QuoteInputs,
} from './quoteDraft';
import { formatKm, money, when } from './format';

export interface QuickQuoteModalProps {
  open: boolean;
  onClose(): void;
  onCreateOrder(h: QuoteHandoff): void;
  initialQuoteId?: string | null;
}

/* ------------------------------------------------------------ left column */

interface LeftColumn {
  customer: PickedCustomer | null;
  serviceLevelId: string;
  additionalServiceIds: string[];
  pickup: AddressValue;
  drop: AddressValue;
  /** DateTimeField stamps; '' = not given. */
  pickupAfter: string;
  deliverBefore: string;
}

const EMPTY_ADDRESS: AddressValue = { line1: '', province: '', city: '', postcode: '', lat: null, lng: null };

const EMPTY_LEFT: LeftColumn = {
  customer: null,
  serviceLevelId: '',
  additionalServiceIds: [],
  pickup: EMPTY_ADDRESS,
  drop: EMPTY_ADDRESS,
  pickupAfter: '',
  deliverBefore: '',
};

function pinnedAddress(a: AddressValue): QuoteAddressPayload | null {
  if (a.lat === null || a.lng === null) return null;
  return {
    line1: a.line1.trim(),
    city: a.city.trim(),
    province: a.province.trim() || null,
    postcode: a.postcode.trim() || null,
    lat: a.lat,
    lng: a.lng,
  };
}

/** The same rules as `quoteInputsFromForm`: the drop is non-null once pinned, its postcode possibly ''. */
function inputsOf(l: LeftColumn): QuoteInputs {
  const drop = pinnedAddress(l.drop);
  return {
    // null until a customer is picked; the quote then lists "Customer" as missing.
    clientId: l.customer?.id ?? null,
    clientName: l.customer?.name ?? '',
    serviceLevelId: l.serviceLevelId,
    additionalServiceIds: [...l.additionalServiceIds],
    pickup: pinnedAddress(l.pickup),
    drop: drop ? { ...drop, postcode: l.drop.postcode.trim() } : null,
    pickupAfter: toIsoOrUndefined(l.pickupAfter) ?? null,
    deliverBefore: toIsoOrUndefined(l.deliverBefore) ?? null,
  };
}

const addressValueOf = (a: QuoteAddressDto): AddressValue => ({
  line1: a.line1,
  city: a.city,
  province: a.province ?? '',
  postcode: a.postcode ?? '',
  lat: a.lat,
  lng: a.lng,
});

/** Identity of what is on screen — compared with the last save for "unsaved". */
const editKeyOf = (i: QuoteInputs, d: QuoteDraft): string => JSON.stringify([i, d]);

interface SavedRef {
  id: string;
  ref: string;
  version: number;
}

/* --------------------------------------------------------------- estimate */

interface Estimate {
  facts: [string, string][];
  lines: [string, string][];
  total: [string, string];
  notes: string[];
}

const addressLine = (a: QuoteAddressPayload | null): string =>
  a ? [a.line1, a.city, [a.province, a.postcode].filter(Boolean).join(' ')].filter(Boolean).join(', ') : '';

/** What the caller is told: the quote's own price only — never the rate card or the reasons. */
function estimateOf(calc: QuoteCalcDto, inputs: QuoteInputs, saved: SavedRef | null): Estimate {
  const facts: [string, string][] = [];
  if (saved) facts.push(['Quote', `${saved.ref} v${saved.version}`]);
  facts.push(['Date', when(new Date().toISOString())]);
  facts.push(['Customer', calc.client.name]);
  facts.push(['Service level', calc.serviceLevel.name]);
  facts.push(['Pickup', addressLine(inputs.pickup)]);
  facts.push(['Drop', addressLine(inputs.drop)]);
  if (inputs.pickupAfter) facts.push(['Pickup after', when(inputs.pickupAfter)]);
  if (inputs.deliverBefore) facts.push(['Deliver by', when(inputs.deliverBefore)]);
  if (calc.distance.km !== null) facts.push(['Distance', formatKm(calc.distance.km)]);

  const priced = calc.final.lines.filter((l) => l.kind !== 'TAX');
  const tax = calc.final.lines.filter((l) => l.kind === 'TAX');
  const lines: [string, string][] = [
    ...priced.map((l): [string, string] => [
      l.kind === 'DISTANCE' && l.detail ? `${l.label} (${l.detail})` : l.label,
      money(l.amount),
    ]),
    ['Sub total', money(calc.final.subTotal)],
    ...tax.map((l): [string, string] => [l.label, money(l.amount)]),
  ];
  // The discount comes off the taxed total, so it prints last, just above Total.
  const discountAmount = calc.final.discountAmount ?? 0;
  if (discountAmount > 0) {
    lines.push(
      ['Total before discount', money(calc.final.totalBeforeDiscount ?? calc.final.total + discountAmount)],
      [`Discount (${calc.final.discountPct ?? 0}%)`, money(-discountAmount)],
    );
  }

  return {
    facts,
    lines,
    total: [`Total (${calc.currency})`, money(calc.final.total)],
    notes: [
      calc.waitingTerms.text,
      'This is an estimate, not an invoice. The charge is worked out from the actual distance and waiting time.',
    ].filter(Boolean),
  };
}

function estimateText(e: Estimate): string {
  return [
    'ESTIMATE — Innovo Xpress',
    '',
    ...e.facts.map(([k, v]) => `${k}: ${v}`),
    '',
    ...e.lines.map(([k, v]) => `${k}: ${v}`),
    `${e.total[0]}: ${e.total[1]}`,
    '',
    ...e.notes,
  ].join('\n');
}

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function estimateHtml(e: Estimate): string {
  const row = ([k, v]: [string, string], strong = false) =>
    `<tr${strong ? ' class="total"' : ''}><td>${escapeHtml(k)}</td><td class="r">${escapeHtml(v)}</td></tr>`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Estimate</title><style>
body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#111;margin:32px;font-size:13px}
h1{font-size:28px;letter-spacing:.12em;margin:0}
.sub{color:#555;margin:2px 0 20px}
table{border-collapse:collapse;width:100%;max-width:560px;margin-bottom:16px}
td{padding:4px 0;vertical-align:top}
td.r{text-align:right;white-space:nowrap;padding-left:16px}
.facts td:first-child{color:#555;width:130px}
tr.total td{font-weight:700;border-top:1px solid #111;padding-top:6px;font-size:15px}
p{margin:4px 0;color:#333;max-width:560px}
</style></head><body>
<h1>ESTIMATE</h1><div class="sub">Innovo Xpress</div>
<table class="facts">${e.facts.map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`).join('')}</table>
<table>${e.lines.map((l) => row(l)).join('')}${row(e.total, true)}</table>
${e.notes.map((n) => `<p>${escapeHtml(n)}</p>`).join('')}
</body></html>`;
}

/** Prints from a hidden frame, so only the estimate reaches the printer. */
function printHtml(html: string): void {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  const remove = () => frame.remove();
  frame.onload = () => {
    const w = frame.contentWindow;
    if (!w) return remove();
    w.onafterprint = remove;
    w.focus();
    w.print();
    setTimeout(remove, 60_000);
  };
  frame.srcdoc = html;
  document.body.appendChild(frame);
}

/* ------------------------------------------------------------------ modal */

export function QuickQuoteModal({ open, onClose, onCreateOrder, initialQuoteId = null }: QuickQuoteModalProps) {
  const qc = useQueryClient();
  const { flash } = useToast();
  const serviceLevelOptions = useServiceLevels().map((s) => ({ value: s.id, label: s.name }));

  const [left, setLeft] = useState<LeftColumn>(EMPTY_LEFT);
  const [saved, setSaved] = useState<SavedRef | null>(null);
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);

  const inputs = useMemo(() => inputsOf(left), [left]);
  const quote = useQuoteDraft({ inputs, enabled: open && !loading });
  const { reset, recalculate } = quote;
  const calc = quote.calc;
  const blockers = quote.blockers;
  const blocked = blockers.length > 0;

  // Every open starts clean; with `initialQuoteId` the saved quick quote is
  // mapped back into the left column and its draft seeded into the editor.
  useEffect(() => {
    if (!open) return;
    setLeft(EMPTY_LEFT);
    setSaved(null);
    setSavedKey(null);
    setLoadError(null);
    setSaveError(null);
    setSaving(false);
    setCreating(false);
    setConfirmClose(false);
    reset(null, EMPTY_INPUTS);
    if (!initialQuoteId) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    api
      .getQuote(initialQuoteId)
      .then(({ quote: q }) => {
        if (cancelled) return;
        if (q.consignmentId !== null) {
          setLoadError('Only quick quotes open here.');
          return;
        }
        const seeded = draftFromStoredQuote(q);
        const next: LeftColumn = {
          // A customer deleted since leaves no id: the quote reopens with none
          // picked, and a real one must be chosen before it can be priced again.
          customer: q.client.id ? { id: q.client.id, name: q.client.name, code: q.client.code, phone: null } : null,
          serviceLevelId: q.serviceLevel.id ?? '',
          additionalServiceIds: [...q.additionalServiceIds],
          pickup: addressValueOf(q.pickup),
          drop: addressValueOf(q.drop),
          pickupAfter: q.pickupAfter ? fullStamp(q.pickupAfter) : '',
          deliverBefore: q.deliverBefore ? fullStamp(q.deliverBefore) : '',
        };
        // Baseline first, so the left column filling in never reads as a
        // customer/level change and never wipes the seeded draft.
        reset(seeded.draft, seeded.inputs);
        setLeft(next);
        setSaved({ id: q.id, ref: q.ref, version: q.version });
        setSavedKey(editKeyOf(inputsOf(next), seeded.draft));
      })
      .catch((e: unknown) => {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : 'Could not load the quote.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, initialQuoteId, reset]);

  const set =
    <K extends keyof LeftColumn>(key: K) =>
    (value: LeftColumn[K]) =>
      setLeft((l) => ({ ...l, [key]: value }));

  const editKey = editKeyOf(inputs, quote.draft);
  const unsaved = calc !== null && editKey !== savedKey;
  /** The saved ref still describes what is on screen. */
  const savedCurrent = saved !== null && editKey === savedKey ? saved : null;
  /** A price that can be told to the caller: calculated, fresh and complete. */
  const canTell = calc !== null && !quote.stale && quote.missing.length === 0 && calc.blockers.length === 0;

  const requestClose = () => {
    if (unsaved) setConfirmClose(true);
    else onClose();
  };

  const save = async () => {
    if (!calc || blocked || saving) return;
    const key = editKey;
    setSaving(true);
    setSaveError(null);
    try {
      const dto = await api.saveQuickQuote(toSaveQuickPayload(inputs, quote.draft, calc, saved?.ref ?? null));
      const s = { id: dto.quote.id, ref: dto.quote.ref, version: dto.quote.version };
      setSaved(s);
      setSavedKey(key);
      flash(`Quote ${s.ref} v${s.version} saved.`);
      void qc.invalidateQueries({ queryKey: ['saved-quotes'] });
      void qc.invalidateQueries({ queryKey: ['quote-report'] });
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : 'Could not save the quote.');
      // The card or a rate moved since the price on screen was worked out.
      if (e instanceof ApiError && e.status === 409) void recalculate();
    } finally {
      setSaving(false);
    }
  };

  const createOrder = async () => {
    if (!calc || blocked || creating) return;
    // What is on screen now. The saved quote is linked only while it still
    // describes that (savedCurrent): a price edited after its last save is an
    // unsaved quote, so the order window asks before discarding it.
    const onScreen = { inputs, draft: quote.draft, total: calc.final.total, source: savedCurrent };
    setCreating(true);
    try {
      // A customer added a moment ago must already be in the order's customer list.
      await qc.refetchQueries({ queryKey: REFERENCE_KEY });
    } catch {
      // The order window still opens; the list catches up on its own.
    } finally {
      setCreating(false);
    }
    const reference = qc.getQueryData<Awaited<ReturnType<typeof api.reference>>>(REFERENCE_KEY);
    const handoff: QuoteHandoff = {
      initialValues: formValuesFromInputs(onScreen.inputs, reference?.clients),
      draft: onScreen.draft,
      sourceQuoteId: onScreen.source?.id ?? null,
      quoteRef: onScreen.source?.ref ?? null,
      quotedTotal: onScreen.total,
    };
    onCreateOrder(handoff);
  };

  const copyEstimate = async () => {
    if (!calc || !canTell) return;
    try {
      await navigator.clipboard.writeText(estimateText(estimateOf(calc, inputs, savedCurrent)));
      flash('Estimate copied.');
    } catch {
      flash('Could not copy the estimate.');
    }
  };

  const printEstimate = () => {
    if (!calc || !canTell) return;
    printHtml(estimateHtml(estimateOf(calc, inputs, savedCurrent)));
  };

  const clientId = left.customer?.id ?? null;

  return (
    <>
      <Modal
        open={open}
        onClose={requestClose}
        title="Quick quote"
        width={1180}
        footer={
          <div className="flex flex-col gap-2">
            {saveError && <p className="text-sm text-destructive">{saveError}</p>}
            <div className="flex flex-wrap items-center justify-end gap-2">
              {blocked && (
                <span className="mr-auto text-xs text-muted-foreground">Still needed: {blockers.join(', ')}</span>
              )}
              <Button type="button" variant="utility" onClick={requestClose}>
                Close
              </Button>
              <Button type="button" variant="utility" disabled={!canTell} onClick={() => void copyEstimate()}>
                Copy estimate
              </Button>
              <Button type="button" variant="utility" disabled={!canTell} onClick={printEstimate}>
                Print estimate
              </Button>
              <Button type="button" variant="utility" disabled={blocked || saving} onClick={() => void save()}>
                {saving ? 'Saving…' : 'Save quote'}
              </Button>
              <Button type="button" variant="primary" disabled={blocked || creating} onClick={() => void createOrder()}>
                Create order from this quote
              </Button>
            </div>
          </div>
        }
      >
        <div className="flex flex-col gap-3">
          {saved && (
            <p className="text-sm text-muted-foreground">
              Saved as {saved.ref} v{saved.version}
            </p>
          )}
          {loading && <QuoteNote tone="muted">Loading quote…</QuoteNote>}
          {loadError && <QuoteNote tone="danger">{loadError}</QuoteNote>}

          <div className="grid gap-5 lg:grid-cols-[420px_minmax(0,1fr)]">
            <div className="flex min-w-0 flex-col gap-3">
              <Labeled label="Customer" required>
                <CustomerPicker value={left.customer} onChange={set('customer')} />
              </Labeled>
              <Labeled label="Service level" required>
                <ServiceLevelField
                  clientId={clientId}
                  options={serviceLevelOptions}
                  value={left.serviceLevelId}
                  onChange={set('serviceLevelId')}
                />
              </Labeled>
              <ClientServicesField
                clientId={clientId}
                serviceLevelId={left.serviceLevelId || null}
                value={left.additionalServiceIds}
                onChange={set('additionalServiceIds')}
              />
              <AddressField label="Pickup" tone="pickup" value={left.pickup} onSave={set('pickup')} />
              <AddressField label="Drop" tone="drop" value={left.drop} onSave={set('drop')} />
              <div className="grid grid-cols-2 gap-3">
                <OptionalTime
                  label="Pickup after (optional)"
                  value={left.pickupAfter}
                  onChange={set('pickupAfter')}
                />
                <OptionalTime
                  label="Deliver by (optional)"
                  value={left.deliverBefore}
                  onChange={set('deliverBefore')}
                  notBefore={left.pickupAfter || undefined}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                Needed for the After Hour Charge. Deliver-by also picks which rate card applies.
              </p>
            </div>

            <div className="min-w-0">
              <QuoteEditor
                quote={quote}
                afterHoursTimesHint="Enter the pickup-after and deliver-by times on the left."
              />
            </div>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmClose}
        title="Close without saving?"
        body="This quote has not been saved. The customer you added is kept."
        confirmLabel="Close"
        onCancel={() => setConfirmClose(false)}
        onConfirm={() => {
          setConfirmClose(false);
          onClose();
        }}
      />
    </>
  );
}

function Labeled({ label, required, children }: { label: string; required?: boolean; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-xs font-medium text-muted-foreground">
        {label}
        {required && (
          <span aria-hidden className="ml-0.5 text-destructive">
            *
          </span>
        )}
      </span>
      {children}
    </div>
  );
}

/** DateTimeField has no empty state of its own; an optional time needs a way back to "not given". */
function OptionalTime({
  label,
  value,
  onChange,
  notBefore,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  notBefore?: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <DateTimeField label={label} value={value} onChange={onChange} notBefore={notBefore} />
      {value && (
        <Button type="button" variant="ghost" size="sm" className="self-start" onClick={() => onChange('')}>
          Clear
        </Button>
      )}
    </div>
  );
}
