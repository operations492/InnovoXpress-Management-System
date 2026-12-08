import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Checkbox,
  ConfirmDialog,
  Icon,
  Input,
  Modal,
  Select,
  Switch,
  Textarea,
} from '@/ui';
import { cn } from '@/lib/utils';
import { useToast } from '@/components/Toast';
import {
  api,
  type InvoiceDetailDto,
  type InvoiceStatusDto,
  type UseCardPricesDto,
} from '@/lib/api';
import { useAuth } from '@/state/AuthProvider';
import { businessDate } from '@/domain/businessTime';
import { signedMoney } from '@/features/quotes/format';
import { RANGES, rangeFor, type RangeKey } from './dateRanges';
import { InvoicePricePanel } from './components/InvoicePricePanel';
import { BillToModal } from './components/BillToModal';
import { useJobPricing } from './hooks/useJobPricing';
import { WaitBreakdown, combinedWait } from './components/WaitBreakdown';
import { priceChangesOf, repricedNote } from './priceChanges';

/*
 * One invoice: its header, the jobs on it, and the money of whichever job is
 * selected.
 *
 * Open and Closed differ in exactly one way — whether jobs may join or leave —
 * so a biller can stop the intake and still fix the numbers. Approving freezes
 * everything and puts a name against it, which is why it is the only state
 * that cannot be edited through.
 */

const money = (n: number) => `$${n.toFixed(2)}`;
/** A calendar day (invoiceDate, dueDate): the stored day, as-is. */
const day = (iso: string | null) => (iso ? iso.slice(0, 10) : '—');
/** A moment (approvedAt, sentAt, deliveredAt): the business-zone day it fell on. */
const momentDay = (iso: string | null) => (iso ? businessDate(iso) : '—');

const GRID = 'grid min-w-[780px] grid-cols-[104px_84px_1fr_52px_84px_84px_84px_90px] gap-2 items-center';

const STATUS_TONE: Record<InvoiceStatusDto, string> = {
  OPEN: 'bg-amber-100 text-amber-800',
  CLOSED: 'bg-sky-100 text-sky-800',
  APPROVED: 'bg-emerald-100 text-emerald-800',
};

export function InvoiceDetailPage() {
  const { invoiceId = '' } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { flash } = useToast();
  // Presentation only: the server refuses the admin-only actions to anyone else.
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';

  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [sending, setSending] = useState(false);
  const [billToOpen, setBillToOpen] = useState(false);
  const [confirmApprove, setConfirmApprove] = useState(false);
  const [confirmCard, setConfirmCard] = useState(false);

  const invoice = useQuery({
    queryKey: ['invoice', invoiceId],
    queryFn: () => api.getInvoice(invoiceId),
    enabled: Boolean(invoiceId),
  });

  const inv = invoice.data;
  const locked = inv?.status === 'APPROVED';
  const open = inv?.status === 'OPEN';

  // Keep a job selected so the right pane is never pointlessly empty.
  useEffect(() => {
    if (!inv) return;
    if (selected && inv.lines.some((l) => l.id === selected)) return;
    setSelected(inv.lines[0]?.id ?? null);
  }, [inv, selected]);

  /** Every mutation answers with the whole invoice, so one setter serves all. */
  const landed = (next: InvoiceDetailDto, note: string) => {
    qc.setQueryData(['invoice', invoiceId], next);
    void qc.invalidateQueries({ queryKey: ['invoices'] });
    flash(note);
  };
  const failed = (e: Error) => flash(e.message);
  /*
   * A job's price moved (hand edit, Reprice, a card/quote switch or a quote
   * version picked): its price
   * history may have a new row, and the quote-vs-invoice report reads the
   * line's total and where it was priced from. The order's own quotes carry the
   * same log into Task History, so that copy goes stale too.
   */
  const priceMoved = (next: InvoiceDetailDto, lineId: string) => {
    void qc.invalidateQueries({ queryKey: ['invoice-line-price-log', invoiceId, lineId] });
    void qc.invalidateQueries({ queryKey: ['quote-report'] });
    const consignmentId = next.lines.find((l) => l.id === lineId)?.consignment.id;
    if (consignmentId) void qc.invalidateQueries({ queryKey: ['consignment-quotes', consignmentId] });
  };

  const setStatus = useMutation({
    mutationFn: (status: 'OPEN' | 'CLOSED') => api.updateInvoice(invoiceId, { status }),
    onSuccess: (r) => landed(r, r.status === 'OPEN' ? 'Invoice re-opened' : 'Invoice closed'),
    onError: failed,
  });

  /*
   * Saved on change, not behind a Save button: a date picker commits a whole
   * date at once, so there is no half-typed state to protect against, and a
   * button would only be one more way to lose the edit by navigating away.
   */
  const setBillTo = useMutation({
    mutationFn: (billTo: Parameters<typeof api.updateInvoice>[1]['billTo']) =>
      api.updateInvoice(invoiceId, { billTo }),
    onSuccess: (r) => {
      setBillToOpen(false);
      landed(
        r,
        r.billToOverride ? 'Bill To overridden for this invoice' : 'Back to the customer’s details',
      );
    },
    onError: failed,
  });

  const setDates = useMutation({
    mutationFn: (body: { invoiceDate?: string; dueDate?: string }) =>
      api.updateInvoice(invoiceId, body),
    onSuccess: (r) => landed(r, 'Dates updated'),
    onError: failed,
  });

  const approve = useMutation({
    mutationFn: () => api.approveInvoice(invoiceId),
    onSuccess: (r) => landed(r, 'Approved and locked'),
    onError: failed,
  });

  const unapprove = useMutation({
    mutationFn: () => api.unapproveInvoice(invoiceId),
    onSuccess: (r) => landed(r, 'Un-approved — it is editable again'),
    onError: failed,
  });

  const editLine = useMutation({
    mutationFn: (vars: { lineId: string; body: Parameters<typeof api.editInvoiceLine>[2] }) =>
      api.editInvoiceLine(invoiceId, vars.lineId, vars.body),
    onSuccess: (r, vars) => {
      landed(r, 'Price updated');
      priceMoved(r, vars.lineId);
    },
    onError: failed,
  });

  const reprice = useMutation({
    mutationFn: (lineId: string) => api.repriceInvoiceLine(invoiceId, lineId),
    onSuccess: (r, lineId) => {
      landed(r, repricedNote(r, lineId));
      priceMoved(r, lineId);
    },
    onError: failed,
  });

  /** Admin only: charge one row of a quoted job from the rate card or the quote. */
  const switchSource = useMutation({
    mutationFn: (vars: { lineId: string; key: string; source: 'CARD' | 'QUOTE' }) =>
      api.setInvoiceLinePriceSource(invoiceId, vars.lineId, { key: vars.key, source: vars.source }),
    onSuccess: (r, vars) => {
      landed(r, `Price switched to ${vars.source === 'CARD' ? 'card' : 'quoted'} price.`);
      priceMoved(r, vars.lineId);
    },
    onError: failed,
  });

  /** Admin only: price one job from a chosen saved quote version, or the rate card alone. */
  const pickQuote = useMutation({
    mutationFn: (vars: { lineId: string; quoteId: string | null }) =>
      api.setInvoiceLineQuote(invoiceId, vars.lineId, vars.quoteId),
    onSuccess: (r, vars) => {
      landed(r, pickQuoteNote(r, vars.lineId, vars.quoteId));
      priceMoved(r, vars.lineId);
    },
    onError: failed,
  });

  /*
   * Admin only: every job repriced from the rate card as if it had no quote.
   * Jobs the card cannot price are left as they were and named in the toast.
   * Many prices may have moved, so every job's history and quotes go stale.
   */
  const cardPrices = useMutation({
    mutationFn: () => api.applyInvoiceCardPrices(invoiceId),
    onSuccess: (r) => {
      landed(r.invoice, cardPricesNote(r));
      void qc.invalidateQueries({ queryKey: ['invoice-line-price-log', invoiceId] });
      void qc.invalidateQueries({ queryKey: ['quote-report'] });
      for (const l of r.invoice.lines) {
        void qc.invalidateQueries({ queryKey: ['consignment-quotes', l.consignment.id] });
      }
    },
    onError: failed,
  });

  const removeLine = useMutation({
    mutationFn: (lineId: string) => api.removeInvoiceLine(invoiceId, lineId),
    onSuccess: (r) => landed(r, 'Job removed and returned to the pool'),
    onError: failed,
  });

  const addLines = useMutation({
    mutationFn: (ids: string[]) => api.addInvoiceLines(invoiceId, ids),
    onSuccess: (r) => {
      setAdding(false);
      landed(r, 'Jobs added');
      void qc.invalidateQueries({ queryKey: ['invoiceCandidates'] });
    },
    onError: (e: Error) => {
      failed(e);
      // The server refuses the whole batch and names the jobs it would not
      // take. The dialog stays open, so refetch the list: whatever was billed
      // meanwhile drops out of it instead of being offered again.
      void qc.invalidateQueries({ queryKey: ['invoiceCandidates'] });
      // The refusal may be that the invoice was approved or closed meanwhile:
      // refetch it so the page stops offering what it can no longer do.
      void qc.invalidateQueries({ queryKey: ['invoice', invoiceId] });
    },
  });

  const print = useMutation({
    mutationFn: () => api.invoicePdf(invoiceId),
    // Opened in a tab rather than downloaded, so the operator gets the
    // browser's own print dialog — the same choice the docket makes.
    onSuccess: (blob) => {
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
    onError: failed,
  });

  const busy =
    editLine.isPending ||
    reprice.isPending ||
    removeLine.isPending ||
    setStatus.isPending ||
    switchSource.isPending ||
    pickQuote.isPending ||
    cardPrices.isPending;

  if (invoice.isPending) {
    return <p className="p-4 text-[12px] text-muted-foreground sm:p-6">Loading…</p>;
  }
  if (!inv) {
    return <p className="p-4 text-[12px] text-muted-foreground sm:p-6">Invoice not found.</p>;
  }

  const line = inv.lines.find((l) => l.id === selected) ?? null;
  const subTotal = inv.baseTotal + inv.serviceTotal + inv.levyTotal;
  // Quoted prices that differ from the rate card: approving them is a
  // decision, so they are put in front of whoever approves.
  const changes = priceChangesOf(inv);
  const qs = inv.quoteSummary;
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  // A quoted job has a card price only if the card matched it; any other job
  // only if it was priced on a card at all.
  const cardPriceable = inv.lines.some((l) =>
    l.priceSource === 'QUOTE' ? l.cardGrandTotal !== null : l.rateCardId !== null,
  );

  return (
    /*
     * Below xl the whole page scrolls: the stacked summary cards are taller than
     * a phone or tablet screen, and an inner-scrolling lines pane under them
     * would be squeezed to nothing. From xl up it is the fixed header + scrolling
     * lines/price pane it always was.
     */
    <div className="flex h-full flex-col overflow-y-auto xl:overflow-visible">
      {/* ------------------------------------------------------- header */}
      <div className="flex flex-wrap items-center gap-3 px-3 pt-3 pb-2 sm:px-4 sm:pt-4">
        <button
          type="button"
          onClick={() => navigate('/finance/invoices')}
          className="-ml-2.5 flex size-9 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground sm:ml-0 sm:size-auto"
          aria-label="Back to invoices"
        >
          <Icon name="chevronLeft" size={16} />
        </button>
        <h1 className="font-display text-[22px] font-bold tracking-tight text-foreground">
          Invoice {inv.number}
        </h1>
        <span className={cn('rounded px-2 py-0.5 text-[11px] font-medium', STATUS_TONE[inv.status])}>
          {inv.status === 'APPROVED' ? 'Approved & Locked' : inv.status === 'OPEN' ? 'Open' : 'Closed'}
        </span>

        <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
          {!locked && (
            <label className="flex min-h-9 items-center gap-2 text-[11px] text-muted-foreground sm:min-h-0">
              <Switch
                checked={open}
                disabled={setStatus.isPending}
                // `e`, not a boolean: this Switch hands its onChange a
                // synthetic event, and an object is always truthy — which is
                // why every toggle used to send OPEN and nothing ever closed.
                onChange={(e) => setStatus.mutate(e.target.checked ? 'OPEN' : 'CLOSED')}
              />
              {open ? 'Open — jobs can be added' : 'Closed — no more jobs'}
            </label>
          )}
          <Button
            variant="utility"
            size="sm"
            leadingIcon={<Icon name="download" size={14} />}
            disabled={print.isPending}
            onClick={() => print.mutate()}
          >
            Print
          </Button>
          {/*
            Disabled, with the reason on hover, rather than hidden: a missing
            button reads as "this system cannot email invoices", when the truth
            is "not until it is approved".
          */}
          <Button
            variant="utility"
            size="sm"
            leadingIcon={<Icon name="mail" size={14} />}
            disabled={!locked || inv.lines.length === 0}
            title={
              !locked
                ? 'Approve & lock the invoice first: customers only receive final numbers'
                : inv.lines.length === 0
                  ? 'There are no consignments on this invoice'
                  : undefined
            }
            onClick={() => setSending(true)}
          >
            Send invoice
          </Button>
          {locked ? (
            <Button
              variant="utility"
              size="sm"
              disabled={unapprove.isPending}
              onClick={() => unapprove.mutate()}
            >
              Un-approve
            </Button>
          ) : (
            <Button
              variant="primary"
              size="sm"
              leadingIcon={<Icon name="check" size={14} />}
              disabled={approve.isPending || inv.lines.length === 0}
              onClick={() => (changes.length > 0 ? setConfirmApprove(true) : approve.mutate())}
            >
              Approve &amp; lock
            </Button>
          )}
        </div>
      </div>

      {/* ------------------------------------------------- summary cards */}
      <div className="grid grid-cols-1 gap-3 px-3 pb-3 sm:px-4 md:grid-cols-2 lg:grid-cols-3">
        <Panel title="Invoice info">
          <Fact label="Customer" value={`${inv.client.name} (${inv.client.code})`} />
          <div className="flex items-start justify-between gap-2 text-[11px]">
            <span className="shrink-0 text-muted-foreground">Bill to</span>
            <span className="flex min-w-0 flex-col items-end text-right">
              <span className="flex items-center gap-1.5">
                {inv.billToOverride && (
                  <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                    Override
                  </span>
                )}
                <span className="truncate font-medium">{inv.billTo.name}</span>
              </span>
              {[inv.billTo.line1, inv.billTo.line2, inv.billTo.cityLine]
                .filter(Boolean)
                .map((l) => (
                  <span key={l} className="truncate text-muted-foreground">
                    {l}
                  </span>
                ))}
              {!locked && (
                <button
                  type="button"
                  onClick={() => setBillToOpen(true)}
                  className="mt-0.5 min-h-9 text-[10px] text-primary underline-offset-2 hover:underline sm:min-h-0"
                >
                  {inv.billToOverride ? 'Edit override' : 'Override'}
                </button>
              )}
            </span>
          </div>
          <Fact label="Invoice number" value={inv.number} mono />
          <DateFact
            label="Invoice date"
            value={day(inv.invoiceDate)}
            editable={!locked}
            busy={setDates.isPending}
            onChange={(invoiceDate) => setDates.mutate({ invoiceDate })}
          />
          <DateFact
            label="Due"
            value={day(inv.dueDate)}
            editable={!locked}
            busy={setDates.isPending}
            onChange={(dueDate) => setDates.mutate({ dueDate })}
            /* The gap, spelled out. The due date is computed once at creation
               from the customer's terms and then stands on its own, so the two
               can drift apart — better to see by how much than to assume. */
            hint={`${termDays(inv.invoiceDate, inv.dueDate)} days`}
          />
          <Fact label="Created by" value={inv.createdBy?.email ?? '—'} />
          <Fact
            label="Approved by"
            value={
              inv.approvedBy
                ? `${inv.approvedBy.email} · ${momentDay(inv.approvedAt)}`
                : 'Not approved'
            }
          />
          <Fact
            label="Last sent"
            value={
              inv.sends.length === 0
                ? 'Not sent'
                : `${inv.sends[0].to.join(', ')} · ${momentDay(inv.sends[0].sentAt)}${
                    inv.sends.length > 1 ? ` (${inv.sends.length} sends)` : ''
                  }`
            }
          />
        </Panel>

        <Panel title="Additional info">
          <Fact label="Consignments" value={String(inv.consignmentCount)} mono />
          <Fact label="Total items" value={String(inv.totalQty)} mono />
          <Fact label="Total weight" value={`${inv.totalWeightLb} lb`} mono />
          <Fact label="Currency" value={inv.currency} mono />
          {/* The invoice's rate; a job may carry its own, which the totals use. */}
          <Fact
            label="Tax rate"
            value={inv.taxPct === 0 ? 'Exempt' : `${inv.taxPct}%`}
            note={
              inv.lines.some((l) => Number(l.taxPct ?? inv.taxPct) !== Number(inv.taxPct))
                ? 'some jobs differ'
                : undefined
            }
            mono
          />
        </Panel>

        <Panel title="Price summary">
          <Fact label="Base total" value={money(inv.baseTotal)} mono />
          <Fact label="Additional services" value={money(inv.serviceTotal)} mono />
          {/* One row per levy rate, because jobs priced on different cards
              carry different percentages and the rate is what gets queried. */}
          {inv.levyBreakdown.length === 0 ? (
            <Fact label="Levy" value={money(0)} mono />
          ) : (
            inv.levyBreakdown.map((l) => (
              <Fact key={l.pct} label={l.label} value={money(l.amount)} mono />
            ))
          )}
          <Fact label="Sub total" value={money(subTotal)} mono />
          <Fact label="Tax" value={money(inv.taxTotal)} mono />
          <div className="mt-1 flex items-baseline justify-between border-t pt-1.5">
            <span className="text-[12px] font-semibold text-foreground">Grand total</span>
            <span className="font-mono text-[14px] font-bold text-foreground">
              {money(inv.grandTotal)}
            </span>
          </div>
        </Panel>
      </div>

      {/* ----------------------------------------- consignments + prices */}
      <div className="flex flex-1 flex-col gap-4 px-3 pb-3 sm:px-4 sm:pb-4 xl:min-h-0 xl:flex-row xl:overflow-auto">
        <div className="min-w-0 xl:flex-1">
          {qs.quotedJobs > 0 && (
            <p className="mb-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-[11px] text-sky-900">
              {`${plural(qs.quotedJobs, 'job', 'jobs')} priced from quotes · ${plural(qs.changedPrices, 'price', 'prices')} changed from rate card · ${signedMoney(qs.deltaVsCard)} vs card`}
              {qs.jobsWithoutCardPrice > 0 && ` · ${qs.jobsWithoutCardPrice} with no rate card price`}
              {qs.mismatchedQuotes > 0 &&
                ` · ${plural(qs.mismatchedQuotes, 'quote', 'quotes')} didn't match their order`}
            </p>
          )}
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">
              Consignment details ({inv.lines.length})
            </span>
            <div className="flex items-center gap-2">
              {isAdmin && !locked && inv.lines.length > 0 && (
                <Button
                  variant="utility"
                  size="sm"
                  disabled={busy || !cardPriceable}
                  title={
                    cardPriceable ? undefined : 'No job on this invoice has a rate card price'
                  }
                  onClick={() => setConfirmCard(true)}
                >
                  Use rate card price
                </Button>
              )}
              {open && (
                <Button
                  variant="utility"
                  size="sm"
                  leadingIcon={<Icon name="plus" size={14} />}
                  onClick={() => setAdding(true)}
                >
                  Add jobs
                </Button>
              )}
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border bg-card">
            <div
              className={cn(
                GRID,
                'border-b bg-muted px-3 py-2 font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground',
              )}
            >
              <span>Consignment</span>
              <span>Delivered</span>
              <span>Receiver</span>
              <span className="text-right">Qty</span>
              <span className="text-right">Base</span>
              <span className="text-right">Levy</span>
              <span className="text-right">Tax</span>
              <span className="text-right">Total</span>
            </div>

            {inv.lines.length === 0 ? (
              <p className="px-3 py-6 text-[12px] text-muted-foreground">
                No jobs on this invoice.
                {open ? ' Press Add jobs.' : ' Re-open it to add some.'}
              </p>
            ) : (
              inv.lines.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => setSelected(l.id)}
                  className={cn(
                    GRID,
                    'w-full border-b border-l-2 px-3 py-2.5 text-left text-[11px] last:border-b-0 hover:bg-accent sm:py-2',
                    l.id === selected ? 'border-l-primary bg-accent' : 'border-l-transparent',
                  )}
                >
                  <span className="truncate font-mono font-medium text-foreground">
                    {l.consignment.orderNo}
                  </span>
                  <span className="font-mono text-muted-foreground">
                    {momentDay(l.consignment.deliveredAt)}
                  </span>
                  <span className="min-w-0 truncate">
                    {l.consignment.receiver.name}
                    <span className="ml-1 text-muted-foreground">
                      {l.consignment.receiver.city}
                    </span>
                    {l.edited && <span className="ml-1 text-amber-600">· edited</span>}
                    {l.priceSource === 'QUOTE' && (
                      <span className="ml-1 text-sky-700">· quoted</span>
                    )}
                    {l.priceSource === 'QUOTE' &&
                      l.cardGrandTotal !== null &&
                      Math.round((l.grandTotal - l.cardGrandTotal) * 100) !== 0 && (
                        <span
                          className="ml-1 rounded bg-sky-100 px-1 py-px font-mono text-[10px] text-sky-800"
                          title="This job's total against what the rate card would charge"
                        >
                          {signedMoney(l.grandTotal - l.cardGrandTotal)} vs card
                        </span>
                      )}
                    {l.quoteNote && <span className="ml-1 text-amber-600">· quote mismatch</span>}
                  </span>
                  <span className="text-right font-mono">{l.consignment.qty}</span>
                  <span className="text-right font-mono">{money(l.baseAmount)}</span>
                  <span className="text-right font-mono">{money(l.levyAmount)}</span>
                  <span className="text-right font-mono">{money(l.taxAmount)}</span>
                  <span className="text-right font-mono font-semibold">{money(l.grandTotal)}</span>
                </button>
              ))
            )}

            {inv.lines.length > 0 && (
              <div className={cn(GRID, 'border-t bg-muted/60 px-3 py-2 text-[11px] font-semibold')}>
                <span />
                <span />
                <span />
                <span className="text-right font-mono">{inv.totalQty}</span>
                <span className="text-right font-mono">{money(inv.baseTotal)}</span>
                <span className="text-right font-mono">{money(inv.levyTotal)}</span>
                <span className="text-right font-mono">{money(inv.taxTotal)}</span>
                <span className="text-right font-mono">{money(inv.grandTotal)}</span>
              </div>
            )}
          </div>
        </div>

        <aside className="w-full shrink-0 xl:w-[384px]">
          <div className="flex flex-col rounded-xl border bg-card p-3 shadow-[var(--elevation-1)] xl:sticky xl:top-0 xl:min-h-[440px]">
            {line ? (
              <InvoicePricePanel
                invoiceId={inv.id}
                line={line}
                editable={!locked}
                busy={busy}
                canRemove={open}
                onSave={(body) => editLine.mutate({ lineId: line.id, body })}
                onReprice={() => reprice.mutate(line.id)}
                onRemove={() => removeLine.mutate(line.id)}
                onSwitchSource={(key, source) =>
                  switchSource.mutate({ lineId: line.id, key, source })
                }
                onPickQuote={(quoteId) => pickQuote.mutate({ lineId: line.id, quoteId })}
              />
            ) : (
              <p className="text-[12px] text-muted-foreground">
                Pick a consignment to see how its price was worked out.
              </p>
            )}
            {locked && (
              <p className="mt-3 border-t pt-2 text-[11px] text-muted-foreground">
                Approved and locked — un-approve to change anything.
              </p>
            )}
          </div>
        </aside>
      </div>

      <AddJobsModal
        open={adding}
        invoiceId={invoiceId}
        clientId={inv.client.id}
        busy={addLines.isPending}
        onClose={() => setAdding(false)}
        onAdd={(ids) => addLines.mutate(ids)}
      />

      <ConfirmDialog
        open={confirmApprove}
        title="Approve with price changes?"
        confirmLabel="Approve invoice"
        busy={approve.isPending}
        onCancel={() => setConfirmApprove(false)}
        onConfirm={() =>
          approve.mutate(undefined, { onSettled: () => setConfirmApprove(false) })
        }
        body={
          <div className="flex flex-col gap-2">
            <ul className="flex max-h-[280px] flex-col gap-1 overflow-auto text-[12px]">
              {changes.map((c, i) => (
                <li key={`${c.orderNo}-${c.label}-${i}`}>
                  {`${c.orderNo} · ${c.label}: rate card ${c.card === null ? 'none' : money(c.card)} → charged ${money(c.charged)} — ${c.reason}`}
                </li>
              ))}
            </ul>
            <p className="text-[12px] font-medium">
              Total vs rate card: {signedMoney(qs.deltaVsCard)}
            </p>
          </div>
        }
      />

      <ConfirmDialog
        open={confirmCard}
        title="Use rate card prices?"
        confirmLabel="Use rate card prices"
        busy={cardPrices.isPending}
        onCancel={() => setConfirmCard(false)}
        onConfirm={() =>
          cardPrices.mutate(undefined, { onSettled: () => setConfirmCard(false) })
        }
        body={
          <div className="flex flex-col gap-2 text-[12px]">
            <p>
              Every job on this invoice is priced from the rate card, as if it had no quote.
              Quoted prices and hand edits on those jobs are replaced.
            </p>
            <p>Jobs the rate card can&apos;t price are skipped and left as they are.</p>
            <p className="text-muted-foreground">
              A quote version can still be picked again on any job afterwards.
            </p>
          </div>
        }
      />

      <BillToModal
        open={billToOpen}
        customerName={inv.client.name}
        override={inv.billToOverride}
        busy={setBillTo.isPending}
        onClose={() => setBillToOpen(false)}
        onSave={(billTo) => setBillTo.mutate(billTo)}
      />

      <SendInvoiceModal
        open={sending}
        inv={inv}
        onClose={() => setSending(false)}
        onSent={(r, to) => {
          setSending(false);
          landed(r, `Invoice ${r.number} sent to ${to.join(', ')}`);
        }}
      />
    </div>
  );
}

/* ----------------------------------------------------------- send invoice */

/** "a@x.com, b@y.com; c@z.com" -> ["a@x.com", "b@y.com", "c@z.com"]. */
function emails(text: string): string[] {
  return text
    .split(/[,;\s]+/)
    .map((e) => e.trim())
    .filter(Boolean);
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/*
 * The send dialog. To is filled from the customer's saved email and can be
 * changed; Cc and a short message are optional. The subject and attachment are
 * shown so nobody has to wonder what the customer will receive. A failure keeps
 * the dialog open with the server's reason — usually something actionable, like
 * "SMTP_PASS must be a Google App Password".
 */
function SendInvoiceModal({
  open,
  inv,
  onClose,
  onSent,
}: {
  open: boolean;
  inv: InvoiceDetailDto;
  onClose: () => void;
  onSent: (r: InvoiceDetailDto, to: string[]) => void;
}) {
  const [to, setTo] = useState('');
  const [cc, setCc] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // Re-seeded every time it opens: a dialog left with last time's addresses is
  // how an invoice goes to the wrong customer.
  useEffect(() => {
    if (!open) return;
    setTo(inv.billTo.email ?? '');
    // The customer's saved Cc list; still editable for this one send.
    setCc((inv.billTo.ccEmails ?? []).join(', '));
    setMessage('');
    setError('');
  }, [open, inv.billTo.email, inv.billTo.ccEmails]);

  const toList = emails(to);
  const ccList = emails(cc);
  const bad = [...toList, ...ccList].filter((e) => !EMAIL.test(e));

  const send = useMutation({
    mutationFn: () =>
      api.sendInvoice(inv.id, {
        to: toList,
        ...(ccList.length ? { cc: ccList } : {}),
        ...(message.trim() ? { message: message.trim() } : {}),
      }),
    onSuccess: (r) => onSent(r, toList),
    onError: (e: Error) => setError(e.message),
  });

  const canSend = toList.length > 0 && bad.length === 0 && !send.isPending;

  return (
    <Modal
      open={open}
      title={`Send invoice ${inv.number}`}
      width={560}
      onClose={onClose}
      footer={
        <div className="flex w-full items-center justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            leadingIcon={<Icon name="send" size={14} />}
            disabled={!canSend}
            onClick={() => {
              setError('');
              send.mutate();
            }}
          >
            {send.isPending ? 'Sending…' : 'Send'}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">To</span>
          <Input
            value={to}
            placeholder="customer@example.com"
            onChange={(e) => setTo(e.target.value)}
          />
          {!inv.billTo.email && (
            <span className="text-[11px] text-amber-700">
              This customer has no main email. Type one, or add it on the Clients page.
            </span>
          )}
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">Cc (optional)</span>
          <Input
            value={cc}
            placeholder="Separate several with commas"
            onChange={(e) => setCc(e.target.value)}
          />
        </label>

        {bad.length > 0 && (
          <span className="text-[11px] text-destructive">
            Not a valid email: {bad.join(', ')}
          </span>
        )}

        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">Message (optional)</span>
          <Textarea
            value={message}
            placeholder="Added to the email above the payment details"
            onChange={(e) => setMessage(e.target.value)}
          />
        </label>

        <div className="rounded-md border bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
          <div>
            <span className="font-medium text-foreground">Subject:</span> Invoice {inv.number} from
            Innovo Xpress Inc
          </div>
          <div>
            <span className="font-medium text-foreground">Attached:</span> invoice-{inv.number}.pdf
          </div>
        </div>

        {inv.sends.length > 0 && (
          <div className="text-[11px] text-muted-foreground">
            <span className="font-medium text-foreground">Sent before:</span>
            {inv.sends.slice(0, 3).map((s) => (
              <div key={s.id}>
                {businessDate(s.sentAt)} to {s.to.join(', ')}
                {s.cc.length ? ` (cc ${s.cc.join(', ')})` : ''} by {s.sentBy}
              </div>
            ))}
          </div>
        )}

        {error && (
          <p className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-[12px] text-destructive">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

/* ----------------------------------------------------------- fragments */

/** "Priced 4 jobs from the rate card · 2 skipped: A (why); B (why)", the first three named. */
/*
 * What a picked quote version actually did, read from the job as it came back:
 * a version that does not fit the order (another customer or service level) is
 * refused and the card prices the job, so the pick alone cannot say.
 */
function pickQuoteNote(r: InvoiceDetailDto, lineId: string, quoteId: string | null): string {
  const l = r.lines.find((x) => x.id === lineId);
  if (l?.priceSource === 'QUOTE') {
    return l.quote ? `Priced from quote ${l.quote.ref} v${l.quote.version}` : 'Priced from quote';
  }
  if (quoteId) return l?.quoteNote || 'The quote could not be used — priced from the rate card';
  return 'Priced from the rate card';
}

function cardPricesNote(r: UseCardPricesDto): string {
  const priced = `Priced ${r.priced} job${r.priced === 1 ? '' : 's'} from the rate card`;
  if (r.skipped.length === 0) return priced;
  const named = r.skipped
    .slice(0, 3)
    .map((s) => `${s.orderNo} (${s.reason})`)
    .join('; ');
  const more = r.skipped.length - 3;
  return `${priced} · ${r.skipped.length} skipped: ${named}${more > 0 ? ` +${more} more` : ''}`;
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border bg-card">
      <div className="border-b bg-muted px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">
        {title}
      </div>
      <div className="flex flex-col gap-1 p-3">{children}</div>
    </div>
  );
}

/** Whole days between the two, which is what a payment term is quoted in. */
function termDays(from: string, to: string): number {
  const ms = new Date(to).getTime() - new Date(from).getTime();
  return Math.round(ms / 86_400_000);
}

function DateFact({
  label,
  value,
  editable,
  busy,
  onChange,
  hint,
}: {
  label: string;
  value: string;
  editable: boolean;
  busy: boolean;
  onChange: (next: string) => void;
  hint?: string;
}) {
  if (!editable) {
    return <Fact label={label} value={hint ? `${value} · ${hint}` : value} mono />;
  }
  return (
    <div className="flex items-center justify-between gap-2 text-[11px]">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="flex items-center gap-1.5">
        {hint && <span className="font-mono text-[10px] text-muted-foreground">{hint}</span>}
        <Input
          type="date"
          value={value}
          disabled={busy}
          onChange={(e) => {
            // An empty or half-cleared picker is not a date. Ignore it rather
            // than sending something the server has to reject.
            if (e.target.value) onChange(e.target.value);
          }}
          style={{ width: 140 }}
          inputStyle={{ height: 26, fontSize: 11 }}
        />
      </span>
    </div>
  );
}

function Fact({
  label,
  value,
  mono,
  note,
}: {
  label: string;
  value: string;
  mono?: boolean;
  /** A muted qualifier after the value. */
  note?: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-[11px]">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className={cn('min-w-0 truncate text-right text-foreground', mono && 'font-mono')}>
        {value}
        {note && <span className="font-sans text-muted-foreground">{` · ${note}`}</span>}
      </span>
    </div>
  );
}

/** The same picker the creation flow uses, limited to this customer. */
function AddJobsModal({
  open,
  invoiceId,
  clientId,
  busy,
  onClose,
  onAdd,
}: {
  open: boolean;
  invoiceId: string;
  clientId: string;
  busy: boolean;
  onClose: () => void;
  onAdd: (ids: string[]) => void;
}) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  /*
   * Wide by default, and changeable.
   *
   * This used to be a hard-coded 90 days, which meant a job delivered 91 days
   * ago looked exactly like a job that did not exist — and the difference is
   * revenue. "All time" is the floor now, so an empty list is empty for a
   * reason you can check rather than one you have to guess.
   */
  const [range, setRange] = useState<RangeKey>('all');
  const [custom, setCustom] = useState(rangeFor('last30'));
  /*
   * When this opening of the dialog began; the rolling presets are measured
   * from it. Recomputing them on every render gave 'last24' a new millisecond
   * timestamp — so a new query key — each render, and a fetch that never
   * settled. Null while closed, so a reopening never queries last time's window.
   */
  const [openedAt, setOpenedAt] = useState<number | null>(null);

  // Listing is free; pricing a job is a paid lookup, so only ticked jobs are
  // priced — at this invoice's own tax rate.
  const pricing = useJobPricing({ clientId, invoiceId, picked, setPicked, enabled: open });
  const resetPricing = pricing.reset;

  // A clean start on every opening. The modal stays mounted, so last time's
  // ticks used to survive a successful add and resubmit jobs already on the
  // invoice — and a rate card may have changed since last time's prices.
  useEffect(() => {
    if (!open) {
      setOpenedAt(null);
      return;
    }
    setPicked(new Set());
    resetPricing();
    setOpenedAt(Date.now());
  }, [open, resetPricing]);

  const dates = useMemo(
    () => (range === 'custom' ? { from: custom.from, to: custom.to } : rangeFor(range)),
    [range, custom.from, custom.to, openedAt],
  );

  const rangeError =
    range !== 'custom'
      ? null
      : !custom.from || !custom.to
        ? 'Pick a start and an end date.'
        : custom.from > custom.to
          ? 'The start date must not be after the end date.'
          : null;

  const candidates = useQuery({
    queryKey: ['invoiceCandidates', clientId, dates.from, dates.to],
    queryFn: () => api.invoiceCandidates({ clientId, from: dates.from, to: dates.to }),
    enabled: open && openedAt !== null && !rangeError,
    staleTime: 30_000,
    retry: 1,
  });

  // Ticks only ever name listed jobs: one that left the list (billed elsewhere,
  // or refused by the server and refetched) must not be priced, counted or sent.
  useEffect(() => {
    const listed = candidates.data?.jobs;
    if (!listed) return;
    const ids = new Set(listed.map((j) => j.consignmentId));
    setPicked((prev) => {
      const next = new Set([...prev].filter((id) => ids.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [candidates.data]);

  const jobs = candidates.data?.jobs ?? [];
  const knownBad = (id: string) =>
    pricing.prices.get(id)?.ok === false || pricing.unavailable.has(id);
  const selectable = jobs.filter((j) => !knownBad(j.consignmentId));
  const allTicked =
    selectable.length > 0 && selectable.every((j) => picked.has(j.consignmentId));
  const toAdd = jobs.filter((j) => picked.has(j.consignmentId)).map((j) => j.consignmentId);
  // Ticked but not priced yet — including the debounce before a batch is sent.
  const waiting = [...picked].filter(
    (id) => !pricing.prices.has(id) && !pricing.failed.has(id) && !pricing.unavailable.has(id),
  ).length;

  const tick = (id: string, on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  return (
    <Modal
      open={open}
      title="Add jobs to this invoice"
      width={720}
      onClose={onClose}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="font-mono text-[11px] text-muted-foreground">
              {picked.size} selected · {money(pricing.total)}
              {waiting > 0 ? ` · pricing ${waiting}…` : ''}
            </span>
            {pricing.error && (
              <span className="flex items-center gap-2 text-[11px] text-destructive">
                <span className="min-w-0 truncate">{pricing.error}</span>
                <Button variant="ghost" size="sm" onClick={() => pricing.retry()}>
                  Retry
                </Button>
              </span>
            )}
          </div>
          <div className="ml-auto flex shrink-0 gap-2">
            <Button variant="ghost" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              // Only once every ticked job has a price: the server refuses the
              // whole batch if any one of them cannot be billed.
              disabled={busy || toAdd.length === 0 || !pricing.ready}
              onClick={() => onAdd(toAdd)}
            >
              Add {toAdd.length} job{toAdd.length === 1 ? '' : 's'}
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-3 py-3 sm:p-4">
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1">
            <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">
              Delivered
            </span>
            <Select
              value={range}
              onChange={(e) => {
                setRange(e.target.value as RangeKey);
                setPicked(new Set());
              }}
              options={RANGES.map((r) => ({ value: r.value, label: r.label }))}
              style={{ width: 170 }}
            />
          </label>

          {range === 'custom' && (
            <>
              <Input
                type="date"
                value={custom.from}
                onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))}
                style={{ width: 150 }}
              />
              <Input
                type="date"
                value={custom.to}
                onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))}
                style={{ width: 150 }}
              />
            </>
          )}

          {!rangeError && !candidates.isError && (
            <span className="pb-2 font-mono text-[10px] text-muted-foreground">
              {candidates.data ? `${jobs.length} available` : '…'}
            </span>
          )}
        </div>

        {rangeError ? (
          <p className="py-6 text-center text-[12px] text-destructive">{rangeError}</p>
        ) : candidates.isError ? (
          <div className="flex flex-col items-center gap-2 py-6 text-center text-[12px] text-destructive">
            <span>Could not load the jobs: {candidates.error.message}</span>
            <Button variant="utility" size="sm" onClick={() => void candidates.refetch()}>
              Retry
            </Button>
          </div>
        ) : candidates.isPending ? (
          <p className="py-6 text-center text-[12px] text-muted-foreground">Loading jobs…</p>
        ) : jobs.length === 0 ? (
          <p className="py-6 text-center text-[12px] text-muted-foreground">
            No delivered, uninvoiced jobs for this customer in that range. A job already on
            another invoice will not appear here whatever range you pick.
          </p>
        ) : (
          <>
            {candidates.data?.truncated && (
              <p className="text-[11px] text-muted-foreground">
                Showing the oldest {candidates.data.limit} jobs — narrow the dates to see the rest.
              </p>
            )}
            <div className="max-h-[360px] overflow-auto rounded-md border">
              <label className="sticky top-0 z-10 flex items-center gap-2 border-b bg-muted px-3 py-2.5 text-[11px] text-muted-foreground sm:py-2">
                <Checkbox
                  checked={allTicked}
                  disabled={selectable.length === 0}
                  onChange={() =>
                    setPicked(
                      allTicked ? new Set() : new Set(selectable.map((j) => j.consignmentId)),
                    )
                  }
                />
                Select all {selectable.length}
              </label>
              {jobs.map((j) => {
                const id = j.consignmentId;
                const priced = pricing.prices.get(id);
                const gone = pricing.unavailable.has(id);
                const ticked = picked.has(id);
                return (
                  <div
                    key={id}
                    className="grid min-w-[540px] grid-cols-[28px_110px_90px_1fr_90px] items-center gap-2 border-b px-3 py-2 text-[11px] last:border-b-0"
                  >
                    <Checkbox
                      checked={ticked}
                      disabled={priced?.ok === false || gone}
                      onChange={(e) => tick(id, e.target.checked)}
                    />
                    <span className="font-mono font-medium">{j.orderNo}</span>
                    <span className="font-mono text-muted-foreground">
                      {momentDay(j.deliveredAt)}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate">
                        {j.receiverName}{' '}
                        <span className="text-muted-foreground">{j.receiverCity}</span>
                        {priced?.ok && priced.rateCardId === null && (
                          // Goes on at $0 to be priced by hand; say so beside the $0.
                          <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                            No rate card
                          </span>
                        )}
                      </span>
                      {gone ? (
                        <span className="block text-[10px] text-muted-foreground">
                          No longer available to invoice
                        </span>
                      ) : priced && !priced.ok ? (
                        priced.problem && (
                          <span className="block text-[10px] text-amber-700">{priced.problem}</span>
                        )
                      ) : priced?.ok && priced.warnings.length > 0 ? (
                        <span className="block text-[10px] text-amber-700">
                          {priced.warnings.join(' · ')}
                        </span>
                      ) : null}
                      {/* Once priced, the server's figures; until then the two
                          stops as listed, with free and charged left off. */}
                      {priced?.ok ? (
                        <WaitBreakdown
                          className="mt-0.5"
                          pickupMinutes={priced.pickupWaitMinutes}
                          deliveryMinutes={priced.deliveryWaitMinutes}
                          totalMinutes={priced.waitMinutes}
                          freeMinutes={priced.freeWaitMinutes}
                          chargedMinutes={priced.chargedWaitMinutes}
                        />
                      ) : (
                        <WaitBreakdown
                          className="mt-0.5"
                          priced={false}
                          pickupMinutes={j.pickupWaitMinutes}
                          deliveryMinutes={j.deliveryWaitMinutes}
                          totalMinutes={combinedWait(j.pickupWaitMinutes, j.deliveryWaitMinutes)}
                          freeMinutes={null}
                          chargedMinutes={null}
                        />
                      )}
                    </span>
                    <span className="text-right font-mono">
                      {gone ? (
                        <span className="text-muted-foreground">Gone</span>
                      ) : priced?.ok ? (
                        <span className="font-semibold">{money(priced.grandTotal)}</span>
                      ) : priced ? (
                        '—'
                      ) : ticked && !pricing.failed.has(id) ? (
                        <span className="text-muted-foreground">Pricing…</span>
                      ) : null}
                    </span>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
