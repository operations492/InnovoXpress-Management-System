import { useEffect, useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Icon, Input } from '@/ui';
import { WaitBreakdown } from './WaitBreakdown';
import { cn } from '@/lib/utils';
import { zonedParts } from '@/domain/businessTime';
import { useAuth } from '@/state/AuthProvider';
import { PriceLogList } from '@/features/quotes/components/PriceLogList';
import {
  api,
  type EditInvoiceLinePayload,
  type InvoiceLineDto,
  type InvoicePriceLineDto,
  type PriceLineKindDto,
} from '@/lib/api';

/*
 * One job's money, as the right-hand pane of an invoice.
 *
 * Two readings of the same numbers, stacked. **Price Information** is the flat
 * read-only table — every row, what kind it is, what it came to — and is what
 * someone answering a customer's query actually wants. Beneath it the same
 * rows are grouped into collapsible sections that can be corrected, one group
 * at a time.
 *
 * Levy and Tax AMOUNTS are never typed. They are percentages of the rows
 * above them, so typing over one would make the invoice disagree with its own
 * arithmetic and turn the printed "Levy 27.5%" into a label rather than a
 * fact. Their percentages can be changed — the levy % and this job's tax % —
 * and the server works the amount out again from the new rate.
 */

const money = (n: number) => `$${n.toFixed(2)}`;
/** A price that may not exist on one side (no card, not in the quote). */
const maybeMoney = (n: number | null) => (n === null ? '—' : money(n));

type PriceSide = 'CARD' | 'QUOTE';

/*
 * The rows of a quoted job an admin may charge from the other side.
 *
 * Keyed on the row's kind, never on `p.editable`: that flag means "may be
 * typed over", and the levy's amount is not typeable yet is exactly a row
 * whose card and quoted prices can differ.
 */
const SWITCHABLE: PriceLineKindDto[] = ['BASE', 'DISTANCE', 'WAITING', 'SERVICE', 'LEVY'];
/** Rows that can be typed over, so a null source means "typed by hand". */
const TYPEABLE: PriceLineKindDto[] = ['BASE', 'DISTANCE', 'WAITING', 'SERVICE'];

/** What the summary table prints in its Price Type column. */
const TYPE_LABEL: Record<PriceLineKindDto, string> = {
  BASE: 'Base',
  DISTANCE: 'Base',
  WAITING: 'Base',
  SERVICE: 'Service',
  MANUAL: 'Service',
  LEVY: 'Levy',
  TAX: 'Tax',
};

type GroupId = 'BASE' | 'SERVICE' | 'LEVY' | 'TAX';

const GROUPS: Array<{ id: GroupId; label: string; kinds: PriceLineKindDto[] }> = [
  { id: 'BASE', label: 'Base', kinds: ['BASE', 'DISTANCE', 'WAITING'] },
  { id: 'SERVICE', label: 'Additional services', kinds: ['SERVICE', 'MANUAL'] },
  { id: 'LEVY', label: 'Levy', kinds: ['LEVY'] },
  { id: 'TAX', label: 'Tax', kinds: ['TAX'] },
];

/**
 * Only these two groups' amounts can be typed. Levy and tax are derived: their
 * groups offer the rate instead (`RATE_GROUPS`).
 */
const WRITABLE: GroupId[] = ['BASE', 'SERVICE'];
/** Groups whose percentage, not amount, can be changed. */
const RATE_GROUPS: GroupId[] = ['LEVY', 'TAX'];

/** The value the version picker uses for "the rate card, no quote". */
const CARD_ONLY = '__card__';

type QuoteVersions = Awaited<ReturnType<typeof api.getOrderQuotes>>['versions'];

type Draft = { base: string; distance: string; waiting: string };

function draftOf(line: InvoiceLineDto): Draft {
  const amount = (kind: PriceLineKindDto) =>
    (line.priceLines.find((p) => p.kind === kind)?.amount ?? 0).toFixed(2);
  return { base: amount('BASE'), distance: amount('DISTANCE'), waiting: amount('WAITING') };
}

type Rates = { levy: string; tax: string };

/** `taxPct` is the line's effective rate: its own if typed, else the invoice's. */
function ratesOf(line: InvoiceLineDto): Rates {
  return { levy: String(line.levyPct ?? 0), tax: String(line.taxPct ?? 0) };
}

/**
 * The service charges a person may correct, by price-line key.
 *
 * `editable` is the server's word. Every service charge is typeable now — the
 * After Hour charge too, even when the system added it from the clock. A typed
 * price stands until a Reprice puts the system's back.
 */
function svcOf(line: InvoiceLineDto): Record<string, string> {
  return Object.fromEntries(
    line.priceLines
      .filter((p) => p.kind === 'SERVICE' && p.editable)
      .map((p) => [p.key, p.amount.toFixed(2)]),
  );
}

function manualOf(line: InvoiceLineDto) {
  return line.priceLines
    .filter((p) => p.kind === 'MANUAL')
    .map((p) => ({ label: p.label, amount: p.amount.toFixed(2) }));
}

export interface InvoicePricePanelProps {
  /** The invoice this job is on: the price history is read through it. */
  invoiceId: string;
  line: InvoiceLineDto;
  /** False once the invoice is approved: everything goes read-only. */
  editable: boolean;
  busy: boolean;
  onSave: (body: EditInvoiceLinePayload) => void;
  onReprice: () => void;
  onRemove: () => void;
  /** Charge one row of a quoted job from the rate card or the quote (admins only). */
  onSwitchSource: (key: string, source: PriceSide) => void;
  /**
   * Price the whole job from one saved version of its quote, or from the
   * rate card only when `null` (admins only).
   */
  onPickQuote: (quoteId: string | null) => void;
  /** Absent when the invoice is closed — jobs may not leave a closed invoice. */
  canRemove: boolean;
}

export function InvoicePricePanel({
  invoiceId,
  line,
  editable,
  busy,
  onSave,
  onReprice,
  onRemove,
  onSwitchSource,
  onPickQuote,
  canRemove,
}: InvoicePricePanelProps) {
  const { user } = useAuth();
  const [draft, setDraft] = useState<Draft>(() => draftOf(line));
  const [svc, setSvc] = useState<Record<string, string>>(() => svcOf(line));
  const [manual, setManual] = useState(() => manualOf(line));
  const [rates, setRates] = useState<Rates>(() => ratesOf(line));
  // Base and services open by default: those are the two anyone came to change.
  const [open, setOpen] = useState<Set<GroupId>>(() => new Set<GroupId>(['BASE', 'SERVICE']));
  const [notesOpen, setNotesOpen] = useState(false);
  const [showLog, setShowLog] = useState(false);

  const quoted = line.priceSource === 'QUOTE';
  /** Any saved quote behind this job, used or not: its history is worth reading. */
  const hasQuote = quoted || line.quote !== null;
  /*
   * Choosing the card or the quoted price is the admin's call (operators do
   * not handle invoices). Operators still see both prices and the reasons.
   * The server enforces the same rule; this only decides what is offered.
   */
  const isAdmin = user.role === 'admin';
  const canSwitch = editable && quoted && isAdmin;

  /*
   * Which saved version of the quote prices the job — or none, the rate card
   * only — is the admin's call as well. Asked for every job, not only quoted
   * ones: a job switched to the card alone has to be able to come back.
   */
  const quotes = useQuery({
    queryKey: ['consignment-quotes', line.consignment.id],
    queryFn: () => api.getOrderQuotes(line.consignment.id),
    enabled: isAdmin && editable,
  });
  const versions: QuoteVersions = quotes.data?.versions ?? [];
  const canPick = isAdmin && editable && versions.length > 0;

  const priceLog = useQuery({
    queryKey: ['invoice-line-price-log', invoiceId, line.id],
    queryFn: () => api.invoiceLinePriceLog(invoiceId, line.id),
    enabled: showLog && hasQuote,
  });

  // A different job, or the same one after a save: the server's numbers win.
  useEffect(() => {
    setDraft(draftOf(line));
    setSvc(svcOf(line));
    setManual(manualOf(line));
    setRates(ratesOf(line));
  }, [line]);

  const n = (v: string) => {
    const x = Number(v);
    return Number.isFinite(x) ? Math.round(x * 100) / 100 : 0;
  };

  const rowsOf = (kinds: PriceLineKindDto[]) => line.priceLines.filter((p) => kinds.includes(p.kind));

  /*
   * Each group saves only its own fields.
   *
   * The endpoint reads an absent field as "leave it alone", so updating Base
   * cannot disturb a service charge somebody edited a moment ago — which is
   * the whole point of per-group buttons rather than one for the panel.
   */
  const saveGroup = (id: GroupId) => {
    if (id === 'BASE') {
      onSave({
        baseAmount: n(draft.base),
        distanceAmount: n(draft.distance),
        waitingAmount: n(draft.waiting),
      });
      return;
    }
    onSave({
      serviceAmounts: Object.entries(svc).map(([key, amount]) => ({ key, amount: n(amount) })),
      manualLines: manual
        .filter((m) => m.label.trim())
        .map((m) => ({ label: m.label.trim(), amount: n(m.amount) })),
    });
  };

  const toggle = (id: GroupId) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="flex flex-col gap-4">
      {/* ------------------------------------------------------- heading */}
      {/*
        Reprice and Remove live here rather than under the price groups.
        Buried at the foot of a scrolling pane they were, in practice, not
        found at all — and "take this job off the invoice" is an action
        someone reaches for while looking at the job, not after reading its
        arithmetic.
      */}
      <div className="flex flex-col gap-2 border-b pb-2">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate font-mono text-[13px] font-semibold text-foreground">
              {line.consignment.orderNo}
            </p>
            <p className="truncate text-[11px] text-muted-foreground">
              {line.consignment.receiver.name} · {line.consignment.receiver.city}
            </p>
          </div>
          {line.rateCardId === null && (
            <span
              title={
                quoted
                  ? 'This customer had no active rate card for this job, so it is charged from its quote.'
                  : "This customer had no active rate card. Enter this job's prices by hand; the invoice cannot be approved while it is $0."
              }
              className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800"
            >
              No rate card
            </span>
          )}
          {line.edited && (
            <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
              Edited
            </span>
          )}
        </div>

        {(quoted || canPick) && (
          <div className="flex flex-wrap items-center gap-2">
            {quoted && (
              <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-medium text-sky-800">
                {line.quote
                  ? `Priced from quote ${line.quote.ref} v${line.quote.version} · ${line.quote.createdBy}`
                  : 'Priced from quote'}
              </span>
            )}
            {canPick && (
              <QuotePicker line={line} versions={versions} busy={busy} onPick={onPickQuote} />
            )}
          </div>
        )}

        {/* The quote was for another customer or service level, so the card
            priced this job. Said here because the job otherwise looks normal. */}
        {line.quoteNote && (
          <p className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1.5 text-[11px] text-amber-800">
            {line.quoteNote}
          </p>
        )}

        {editable && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="utility"
              size="sm"
              disabled={busy}
              leadingIcon={<Icon name="refresh" size={13} />}
              onClick={onReprice}
            >
              Reprice
            </Button>
            {canRemove ? (
              <Button
                variant="danger"
                size="sm"
                disabled={busy}
                leadingIcon={<Icon name="trash" size={13} />}
                onClick={onRemove}
              >
                Remove from invoice
              </Button>
            ) : (
              // Said out loud rather than left as a missing button: a control
              // that is simply absent reads as a bug, not as a rule.
              <span className="text-[10px] text-muted-foreground">
                Re-open the invoice to remove jobs
              </span>
            )}
          </div>
        )}
      </div>

      {/* --------------------------------------------- price information */}
      <Section title="Price information">
        {quoted ? (
          <QuotedPriceTable
            line={line}
            canSwitch={canSwitch}
            busy={busy}
            onSwitchSource={onSwitchSource}
          />
        ) : (
          <div className="overflow-hidden rounded-md border">
            <div className="grid grid-cols-[78px_1fr_78px] gap-2 border-b bg-muted px-2 py-1.5 font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">
              <span>Price type</span>
              <span>Title</span>
              <span className="text-right">Price</span>
            </div>
            {line.priceLines.map((p) => (
              <div
                key={p.id}
                className="grid grid-cols-[78px_1fr_78px] gap-2 border-b px-2 py-1.5 text-[11px] last:border-b-0"
              >
                <span className="text-muted-foreground">{TYPE_LABEL[p.kind]}</span>
                <span className="min-w-0 truncate text-foreground">{p.label}</span>
                <span className="text-right font-mono">{money(p.amount)}</span>
              </div>
            ))}
            <div className="grid grid-cols-[78px_1fr_78px] gap-2 border-t bg-muted/60 px-2 py-1.5 text-[11px] font-semibold">
              <span />
              <span>Grand total</span>
              <span className="text-right font-mono">{money(line.grandTotal)}</span>
            </div>
          </div>
        )}
      </Section>

      {/* ------------------------------------------------------- the groups */}
      <div className="flex flex-col gap-2">
        {GROUPS.map((g) => {
          const rows = rowsOf(g.kinds);
          // A group with nothing in it is hidden rather than shown empty —
          // except where something can be added: new lines under Additional
          // services, and a levy or tax by giving the job a rate.
          if (rows.length === 0 && !(editable && g.id !== 'BASE')) return null;

          const subtotal = rows.reduce((s, p) => s + p.amount, 0);
          const isOpen = open.has(g.id);
          const writable = editable && WRITABLE.includes(g.id);
          const rated = editable && RATE_GROUPS.includes(g.id);

          return (
            <div key={g.id} data-group={g.id} className="overflow-hidden rounded-md border">
              <button
                type="button"
                onClick={() => toggle(g.id)}
                className="flex w-full items-center gap-2 border-b bg-card px-2 py-1.5 text-left hover:bg-accent max-md:min-h-10"
              >
                <Icon
                  name="chevronRight"
                  size={12}
                  className={cn(
                    'shrink-0 text-muted-foreground transition-transform',
                    isOpen && 'rotate-90',
                  )}
                />
                <span className="flex-1 text-[11px] font-medium text-foreground">{g.label}</span>
                <span className="font-mono text-[11px] font-semibold">{money(subtotal)}</span>
              </button>

              {isOpen && (
                <div className="bg-muted/30 p-2">
                  {writable && (
                    <div className="mb-1.5 flex justify-end">
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={busy}
                        leadingIcon={<Icon name="check" size={13} />}
                        onClick={() => saveGroup(g.id)}
                      >
                        Update
                      </Button>
                    </div>
                  )}

                  {rated && g.id === 'LEVY' && (
                    <RateField
                      label="Levy %"
                      value={rates.levy}
                      saved={Number(line.levyPct ?? 0)}
                      busy={busy}
                      onChange={(v) => setRates((r) => ({ ...r, levy: v }))}
                      onSave={(levyPct) => onSave({ levyPct })}
                    />
                  )}
                  {rated && g.id === 'TAX' && (
                    <RateField
                      label="Tax %"
                      value={rates.tax}
                      saved={Number(line.taxPct ?? 0)}
                      busy={busy}
                      onChange={(v) => setRates((r) => ({ ...r, tax: v }))}
                      onSave={(taxPct) => onSave({ taxPct })}
                    />
                  )}

                  <div className="overflow-hidden rounded-md border bg-card">
                    <div className="grid grid-cols-[1fr_104px] gap-2 border-b bg-muted px-2 py-1 font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">
                      <span>Title</span>
                      <span className="text-right">{writable ? 'Sub price ($)' : 'Sub price'}</span>
                    </div>

                    {rows.map((p) => (
                      <GroupRow
                        key={p.id}
                        p={p}
                        editable={editable}
                        value={
                          p.kind === 'BASE'
                            ? draft.base
                            : p.kind === 'DISTANCE'
                              ? draft.distance
                              : p.kind === 'WAITING'
                                ? draft.waiting
                                : (svc[p.key] ?? p.amount.toFixed(2))
                        }
                        onChange={(v) => {
                          if (p.kind === 'BASE') setDraft((d) => ({ ...d, base: v }));
                          else if (p.kind === 'DISTANCE') setDraft((d) => ({ ...d, distance: v }));
                          else if (p.kind === 'WAITING') setDraft((d) => ({ ...d, waiting: v }));
                          else setSvc((s) => ({ ...s, [p.key]: v }));
                        }}
                      />
                    ))}

                    {/* Manual lines live with the services: they are the same
                        thing to the levy, which ignores both. */}
                    {g.id === 'SERVICE' &&
                      manual.map((m, i) => (
                        <div
                          key={i}
                          className="grid grid-cols-[1fr_104px] items-center gap-2 border-b px-2 py-1.5 text-[11px] last:border-b-0"
                        >
                          {editable ? (
                            <>
                              <Input
                                value={m.label}
                                placeholder="What is this for?"
                                onChange={(e) =>
                                  setManual((rows2) =>
                                    rows2.map((r, j) =>
                                      j === i ? { ...r, label: e.target.value } : r,
                                    ),
                                  )
                                }
                              />
                              <div className="flex items-center gap-1">
                                <Input
                                  align="right"
                                  value={m.amount}
                                  onChange={(e) =>
                                    setManual((rows2) =>
                                      rows2.map((r, j) =>
                                        j === i ? { ...r, amount: e.target.value } : r,
                                      ),
                                    )
                                  }
                                  style={{ width: 78 }}
                                />
                                <button
                                  type="button"
                                  aria-label="Remove this line"
                                  className="shrink-0 text-muted-foreground hover:text-destructive max-md:p-1"
                                  onClick={() =>
                                    setManual((rows2) => rows2.filter((_, j) => j !== i))
                                  }
                                >
                                  <Icon name="x" size={12} />
                                </button>
                              </div>
                            </>
                          ) : (
                            <>
                              <span className="truncate">{m.label}</span>
                              <span className="text-right font-mono">
                                {money(Number(m.amount))}
                              </span>
                            </>
                          )}
                        </div>
                      ))}

                    {rows.length === 0 && (g.id !== 'SERVICE' || manual.length === 0) && (
                      <p className="px-2 py-2 text-[10px] text-muted-foreground">
                        {g.id === 'LEVY'
                          ? 'No levy on this job.'
                          : g.id === 'TAX'
                            ? 'No tax on this job.'
                            : 'No additional charges on this job.'}
                      </p>
                    )}

                    <div className="grid grid-cols-[1fr_104px] gap-2 border-t bg-muted/60 px-2 py-1.5 text-[11px] font-semibold">
                      <span />
                      <span className="text-right font-mono">{money(subtotal)}</span>
                    </div>
                  </div>

                  {g.id === 'SERVICE' && editable && (
                    <Button
                      variant="utility"
                      size="sm"
                      className="mt-1.5"
                      disabled={busy}
                      leadingIcon={<Icon name="plus" size={13} />}
                      onClick={() => setManual((rows2) => [...rows2, { label: '', amount: '0.00' }])}
                    >
                      Add price line
                    </Button>
                  )}

                  {rated ? (
                    <p className="mt-1.5 text-[10px] text-muted-foreground">
                      The amount is worked out from the %, so only the % can be changed.
                    </p>
                  ) : (
                    !writable && (
                      <p className="mt-1.5 text-[10px] text-muted-foreground">
                        Worked out from the rows above, so there is nothing to type here.
                      </p>
                    )
                  )}
                </div>
              )}
            </div>
          );
        })}

        <div className="flex items-center gap-2 rounded-md border bg-muted px-2 py-2 text-[12px] font-semibold">
          <span className="flex-1">Grand total</span>
          <span className="font-mono">{money(line.grandTotal)}</span>
        </div>
      </div>

      {/* ------------------------------------------------- price history */}
      {/* Fetched only when asked for: most jobs are opened to read a price,
          not to audit how it got there. */}
      {hasQuote && (
        <Section title="Price history">
          <Button variant="ghost" size="sm" onClick={() => setShowLog((s) => !s)}>
            {showLog ? 'Hide price history' : 'Show price history'}
          </Button>
          {showLog && (
            <div className="mt-1.5">
              {priceLog.isPending ? (
                <p className="text-[11px] text-muted-foreground">Loading…</p>
              ) : priceLog.isError ? (
                <p className="text-[11px] text-destructive">{priceLog.error.message}</p>
              ) : (
                <PriceLogList rows={priceLog.data} />
              )}
            </div>
          )}
        </Section>
      )}

      {/* --------------------------------------------- related information */}
      <Section title="Related information">
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
          <Fact label="Consignment" value={line.consignment.orderNo} />
          <Fact label="Reference" value={line.consignment.clientReference ?? '—'} />
          <Fact label="Picked up" value={stamp(line.consignment.pickedUpAt)} />
          <Fact label="Delivered" value={stamp(line.consignment.deliveredAt)} />
          <Fact label="Distance" value={line.distanceKm == null ? '—' : `${line.distanceKm} km`} />
        </dl>

        {/* Pickup and delivery waits are billed together; the free minutes
            come off the total once. Nothing here to switch. */}
        <WaitBreakdown
          className="mt-2"
          pickupMinutes={line.pickupWaitMinutes}
          deliveryMinutes={line.deliveryWaitMinutes}
          totalMinutes={line.waitMinutes}
          freeMinutes={line.freeWaitMinutes}
          chargedMinutes={line.chargedWaitMinutes}
        />

        {/* Both ends in full. The city alone is not enough to settle a query
            about where something actually went. */}
        <div className="mt-2 flex flex-col gap-2">
          <Party label="Sender" p={line.consignment.sender} />
          <Party label="Receiver" p={line.consignment.receiver} />
        </div>

        {line.ratingNotes && (
          <div className="mt-2">
            <button
              type="button"
              className="flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground hover:text-foreground max-md:min-h-9"
              onClick={() => setNotesOpen((o) => !o)}
            >
              <Icon
                name="chevronRight"
                size={11}
                className={cn('transition-transform', notesOpen && 'rotate-90')}
              />
              Rating notes
            </button>
            {notesOpen && (
              <pre className="mt-1 max-h-[160px] overflow-auto whitespace-pre-wrap rounded-md border bg-muted/40 p-2 text-[10px] leading-relaxed text-muted-foreground">
                {line.ratingNotes}
              </pre>
            )}
          </div>
        )}
      </Section>

      {/* ------------------------------------------------------------ items */}
      <div className="overflow-hidden rounded-md border">
        <div className="grid grid-cols-[36px_1fr_64px] gap-2 border-b bg-muted px-2 py-1 font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">
          <span>Qty</span>
          <span>Description</span>
          <span className="text-right">Weight</span>
        </div>
        {line.consignment.items.length === 0 ? (
          <p className="px-2 py-2 text-[10px] text-muted-foreground">No items recorded.</p>
        ) : (
          line.consignment.items.map((it, i) => (
            <div
              key={i}
              className="grid grid-cols-[36px_1fr_64px] gap-2 border-b px-2 py-1 text-[11px] last:border-b-0"
            >
              <span className="font-mono">{it.qty}</span>
              <span className="min-w-0 truncate">{it.description}</span>
              <span className="text-right font-mono">{it.weightLb ?? 0}</span>
            </div>
          ))
        )}
        <div className="grid grid-cols-[36px_1fr_64px] gap-2 border-t bg-muted/60 px-2 py-1 text-[11px] font-semibold">
          <span className="font-mono">{line.consignment.qty}</span>
          <span />
          <span className="text-right font-mono">{line.consignment.weightLb} lb</span>
        </div>
      </div>
    </div>
  );
}

/* ----------------------------------------------------------- fragments */

/*
 * A quoted job's price table: what the card would charge, what the quote
 * said, and what this invoice charges — with the quote's reason under any row
 * still charged from the quote. Admins get a one-step way to charge a row from
 * the other side; a row typed over by hand offers both, so either price can be
 * put back.
 */
function QuotedPriceTable({
  line,
  canSwitch,
  busy,
  onSwitchSource,
}: {
  line: InvoiceLineDto;
  canSwitch: boolean;
  busy: boolean;
  onSwitchSource: (key: string, source: PriceSide) => void;
}) {
  const grid = 'grid grid-cols-[1fr_60px_60px_84px] gap-2';
  return (
    <div className="overflow-hidden rounded-md border">
      <div
        className={cn(
          grid,
          'border-b bg-muted px-2 py-1.5 font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground',
        )}
      >
        <span>Title</span>
        <span className="text-right">Rate card</span>
        <span className="text-right">Quoted</span>
        <span className="text-right">Charged</span>
      </div>
      {line.priceLines.map((p) => {
        const switchable = canSwitch && SWITCHABLE.includes(p.kind);
        return (
          <div
            key={p.id}
            data-price-key={p.key}
            className="border-b px-2 py-1.5 text-[11px] last:border-b-0"
          >
            <div className={cn(grid, 'items-start')}>
              <span className="min-w-0 truncate text-foreground">{p.label}</span>
              <span className="text-right font-mono text-muted-foreground">
                {maybeMoney(p.cardAmount)}
              </span>
              <span className="text-right font-mono text-muted-foreground">
                {maybeMoney(p.quotedAmount)}
              </span>
              <span className="flex flex-col items-end gap-0.5">
                <span className="font-mono">{money(p.amount)}</span>
                <SourceBadge p={p} />
              </span>
            </div>
            {/* A reason belongs to the quoted price: once the row is charged
                from the card or typed over, it no longer explains anything. */}
            {p.reason && p.source === 'QUOTE' && (
              <p className="mt-0.5 text-[10px] text-muted-foreground">
                {p.reasonBy ? `${p.reason} — ${p.reasonBy}` : p.reason}
              </p>
            )}
            {switchable && (
              <div className="mt-1 flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
                {p.source !== 'CARD' && (
                  <SwitchAction
                    label="Use card price"
                    missing={p.cardAmount === null ? 'No rate card price' : null}
                    busy={busy}
                    onClick={() => onSwitchSource(p.key, 'CARD')}
                  />
                )}
                {p.source !== 'QUOTE' && (
                  <SwitchAction
                    label="Use quoted price"
                    missing={p.quotedAmount === null ? 'Not in the quote' : null}
                    busy={busy}
                    onClick={() => onSwitchSource(p.key, 'QUOTE')}
                  />
                )}
              </div>
            )}
          </div>
        );
      })}
      <div className={cn(grid, 'border-t bg-muted/60 px-2 py-1.5 text-[11px] font-semibold')}>
        <span>Grand total</span>
        <span className="text-right font-mono">{maybeMoney(line.cardGrandTotal)}</span>
        <span className="text-right font-mono">{maybeMoney(line.quotedGrandTotal)}</span>
        <span className="text-right font-mono">{money(line.grandTotal)}</span>
      </div>
    </div>
  );
}

/** Where a quoted job's row is charged from. Levy, tax and manual rows with no side get none. */
function SourceBadge({ p }: { p: InvoicePriceLineDto }) {
  const text =
    p.source === 'QUOTE'
      ? 'quote'
      : p.source === 'CARD'
        ? 'card'
        : TYPEABLE.includes(p.kind)
          ? 'by hand'
          : null;
  if (!text) return null;
  return (
    <span
      className={cn(
        'rounded px-1 py-px text-[9px] font-medium',
        p.source === 'QUOTE'
          ? 'bg-sky-100 text-sky-800'
          : p.source === 'CARD'
            ? 'bg-muted text-muted-foreground'
            : 'bg-amber-100 text-amber-800',
      )}
    >
      {text}
    </span>
  );
}

/** One switch, disabled with its reason beside it when that side has no price. */
function SwitchAction({
  label,
  missing,
  busy,
  onClick,
}: {
  label: string;
  missing: string | null;
  busy: boolean;
  onClick: () => void;
}) {
  return (
    <span className="flex items-center gap-1">
      <Button variant="ghost" size="sm" disabled={busy || missing !== null} onClick={onClick}>
        {label}
      </Button>
      {missing && <span className="text-[10px] text-muted-foreground">{missing}</span>}
    </span>
  );
}

/*
 * Which saved version of the job's quote prices it, or the rate card alone.
 *
 * A native select rather than `@/ui`'s Select: that one cannot disable a
 * single option, and the rate card has to be refused — not quietly ignored —
 * when it has no price for this job.
 */
function QuotePicker({
  line,
  versions,
  busy,
  onPick,
}: {
  line: InvoiceLineDto;
  versions: QuoteVersions;
  busy: boolean;
  onPick: (quoteId: string | null) => void;
}) {
  const id = useId();
  const noCard = line.priceSource === 'QUOTE' && line.cardGrandTotal === null;
  // What actually priced the job. A quote that did not match the order (the
  // card priced it, `quoteNote` says why) is not the chosen version.
  const inUse = line.priceSource === 'QUOTE' ? line.quote : null;
  const value = inUse ? inUse.id : CARD_ONLY;
  // The version charged is always offered, even if the list has not caught up with it.
  const unlisted = inUse ? !versions.some((v) => v.id === inUse.id) : false;

  return (
    <span className="flex items-center gap-1.5">
      <label htmlFor={id} className="text-[10px] text-muted-foreground">
        Priced from
      </label>
      <select
        id={id}
        value={value}
        disabled={busy}
        onChange={(e) => onPick(e.target.value === CARD_ONLY ? null : e.target.value)}
        className="h-7 min-w-0 rounded-md border border-input bg-transparent px-2 text-[11px] text-foreground shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
      >
        <option value={CARD_ONLY} disabled={noCard}>
          {noCard ? 'Rate card price — no card price' : 'Rate card price'}
        </option>
        {versions.map((v) => (
          <option key={v.id} value={v.id}>
            {`${v.ref} v${v.version}${v.isCurrent ? ' · current' : ''} · ${money(v.total)}`}
          </option>
        ))}
        {unlisted && inUse && (
          <option value={inUse.id}>{`${inUse.ref} v${inUse.version}`}</option>
        )}
      </select>
    </span>
  );
}

/*
 * The levy's or the tax's percentage. Only the rate is offered: the amount is
 * worked out from it on the server, so the invoice cannot disagree with its
 * own arithmetic. Saved on its own, like every other group.
 */
function RateField({
  label,
  value,
  saved,
  busy,
  onChange,
  onSave,
}: {
  label: string;
  value: string;
  /** The rate the server last returned, so an unchanged value is not re-sent. */
  saved: number;
  busy: boolean;
  onChange: (v: string) => void;
  onSave: (pct: number) => void;
}) {
  const id = useId();
  const pct = value.trim() === '' ? NaN : Math.round(Number(value) * 100) / 100;
  const ok = Number.isFinite(pct) && pct >= 0 && pct <= 100 && pct !== saved;

  return (
    <div className="mb-1.5 flex items-center justify-end gap-2">
      <label htmlFor={id} className="text-[11px] text-muted-foreground">
        {label}
      </label>
      <Input
        id={id}
        align="right"
        inputMode="decimal"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        style={{ width: 72 }}
      />
      <Button
        variant="primary"
        size="sm"
        aria-label={`Update ${label}`}
        disabled={busy || !ok}
        leadingIcon={<Icon name="check" size={13} />}
        onClick={() => onSave(pct)}
      >
        Update
      </Button>
    </div>
  );
}

function GroupRow({
  p,
  editable,
  value,
  onChange,
}: {
  p: InvoicePriceLineDto;
  editable: boolean;
  value: string;
  onChange: (v: string) => void;
}) {
  // `p.editable` is the server's word on whether this particular row may be
  // typed over; `editable` is whether the invoice as a whole is still open.
  // The After Hour charge is typeable now even when the system added it, so
  // its own detail ("after hours", "quoted price") is what is shown.
  const canType = editable && p.editable;

  return (
    <div className="grid grid-cols-[1fr_104px] items-center gap-2 border-b px-2 py-1.5 text-[11px] last:border-b-0">
      <span className="min-w-0 truncate text-foreground">
        {p.label}
        {p.detail && <span className="ml-1 text-[10px] text-muted-foreground">{p.detail}</span>}
      </span>
      {canType ? (
        <Input
          align="right"
          aria-label={p.label}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <span className="text-right font-mono">{money(p.amount)}</span>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-1.5 border-b pb-1 font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">
        {title}
      </p>
      {children}
    </div>
  );
}

/** `2026-11-04 14:32`, business time. A date alone loses the thing being asked about. */
function stamp(iso: string | null): string {
  if (!iso) return '—';
  const p = zonedParts(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}`;
}

function Party({
  label,
  p,
}: {
  label: string;
  p: { name: string; line1: string; city: string; province: string | null; postcode: string | null };
}) {
  return (
    <div className="rounded-md border bg-muted/30 px-2 py-1.5">
      <p className="font-mono text-[9px] uppercase tracking-[0.1em] text-muted-foreground">
        {label}
      </p>
      <p className="truncate text-[11px] font-medium text-foreground">{p.name}</p>
      <p className="truncate text-[10px] text-muted-foreground">{p.line1}</p>
      <p className="truncate text-[10px] text-muted-foreground">
        {[p.city, p.province, p.postcode].filter(Boolean).join(' ')}
      </p>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="min-w-0 font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">
        {label}
      </dt>
      {/* A long client reference breaks rather than pushing the pane sideways. */}
      <dd className="min-w-0 text-right font-mono text-foreground [overflow-wrap:anywhere]">
        {value}
      </dd>
    </>
  );
}
