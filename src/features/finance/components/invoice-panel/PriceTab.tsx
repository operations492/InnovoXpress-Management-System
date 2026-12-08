import { useRef, useState, type ReactNode } from 'react';
import { Button, Icon, IconButton, Input } from '@/ui';
import { cn } from '@/lib/utils';
import type {
  EditInvoiceLinePayload,
  InvoiceLineDto,
  InvoicePriceLineDto,
  PriceLineKindDto,
} from '@/lib/api';
import { Chip, NUM, T_TH } from './invoiceUi';

/*
 * The Price tab of one job on an invoice: a single table that reads top to
 * bottom the way the server does the sum — carriage, the levy on it, the
 * services, subtotal, tax, total.
 *
 * A quoted job shows three prices per row (rate card, quote, charged) and where
 * the charge comes from. Every other job shows what is charged and nothing
 * else: two columns of dashes would only be noise.
 *
 * Every change is a draft until Save, and Save is one request. Levy and tax
 * AMOUNTS are never typed — they are percentages of the rows above them, so only
 * the rate can change and the server works the amount out. While drafts are
 * open the table previews that same arithmetic, so the total moves as you type.
 */

type Side = 'CARD' | 'QUOTE';
type CarriageKind = 'BASE' | 'DISTANCE' | 'WAITING';

const CARRIAGE: PriceLineKindDto[] = ['BASE', 'DISTANCE', 'WAITING'];

/** Where each carriage row's amount goes in the edit request. */
const CARRIAGE_FIELD: Record<CarriageKind, 'baseAmount' | 'distanceAmount' | 'waitingAmount'> = {
  BASE: 'baseAmount',
  DISTANCE: 'distanceAmount',
  WAITING: 'waitingAmount',
};

/*
 * The rows of a quoted job an admin may charge from the other side. Keyed on
 * the kind, never on `p.editable`: the levy cannot be typed, yet its card and
 * quoted prices can still differ.
 */
const SWITCHABLE: PriceLineKindDto[] = ['BASE', 'DISTANCE', 'WAITING', 'SERVICE', 'LEVY'];
/** Rows whose amount can be typed over, so a null source on one means "set by hand". */
const TYPEABLE: PriceLineKindDto[] = ['BASE', 'DISTANCE', 'WAITING', 'SERVICE'];

/** The largest amount one row may be set to. */
const MAX_AMOUNT = 9_999_999;

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
/** The server's own rounding (invoices.service editLine): no epsilon, so the preview matches what Save stores. */
const serverRound2 = (n: number) => Math.round(n * 100) / 100;
const sum = (ns: number[]) => ns.reduce((s, n) => s + n, 0);
/** A table cell: plain two decimals, so the columns line up. */
const fmt = (n: number) => n.toFixed(2);
/** One amount on its own — in a sentence, or the total. */
const money = (n: number) => `$${n.toFixed(2)}`;
const pct = (n: number) => `${round2(n)}%`;

/** Two prices that differ to the cent. False when either is missing. */
function differs(a: number | null, b: number | null): boolean {
  return a !== null && b !== null && Math.round(a * 100) !== Math.round(b * 100);
}

/** One side's prices added up, or null when any of them is missing. */
function sumOrNull(ns: Array<number | null>): number | null {
  let total = 0;
  for (const n of ns) {
    if (n === null) return null;
    total += n;
  }
  return serverRound2(total);
}

/** A typed amount in dollars, or null when it cannot be charged as typed. */
function parseAmount(v: string, min = 0): number | null {
  const s = v.replace(/[$,\s]/g, '');
  if (s === '') return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  const r = round2(n);
  return r >= min && r <= MAX_AMOUNT ? r : null;
}

/** A hand-added line's amount: it may be a credit or a discount, so it may go below zero. */
const parseManual = (v: string) => parseAmount(v, -MAX_AMOUNT);

/** A typed percentage, or null when it is not one from 0 to 100. */
function parsePct(v: string): number | null {
  const s = v.replace(/[%\s]/g, '');
  if (s === '') return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  const r = round2(n);
  return r >= 0 && r <= 100 ? r : null;
}

/* ------------------------------------------------------------------ rows */

interface Rows {
  carriage: InvoicePriceLineDto[];
  levy: InvoicePriceLineDto | undefined;
  services: InvoicePriceLineDto[];
  manual: InvoicePriceLineDto[];
  tax: InvoicePriceLineDto | undefined;
}

/** The job's price lines split into the table's blocks, each in the server's order. */
function rowsOf(line: InvoiceLineDto): Rows {
  const sorted = [...line.priceLines].sort((a, b) => a.sortOrder - b.sortOrder);
  return {
    carriage: sorted.filter((p) => CARRIAGE.includes(p.kind)),
    levy: sorted.find((p) => p.kind === 'LEVY'),
    services: sorted.filter((p) => p.kind === 'SERVICE'),
    manual: sorted.filter((p) => p.kind === 'MANUAL'),
    tax: sorted.find((p) => p.kind === 'TAX'),
  };
}

/* ---------------------------------------------------------------- drafts */

/** A hand-added price line as typed. `origin` is the saved row it started from, if any. */
interface ManualDraft {
  uid: string;
  label: string;
  amount: string;
  origin: InvoicePriceLineDto | null;
}

interface Drafts {
  /** Typed amounts of the carriage and service rows that may be typed over, by row key. */
  amounts: Record<string, string>;
  manual: ManualDraft[];
  levyPct: string;
  taxPct: string;
}

function draftsOf(line: InvoiceLineDto): Drafts {
  const rows = rowsOf(line);
  return {
    amounts: Object.fromEntries(
      [...rows.carriage, ...rows.services]
        .filter((p) => p.editable)
        .map((p) => [p.key, fmt(p.amount)]),
    ),
    manual: rows.manual.map((p) => ({
      uid: p.id,
      label: p.label,
      amount: fmt(p.amount),
      origin: p,
    })),
    levyPct: String(round2(line.levyPct)),
    taxPct: String(round2(line.taxPct)),
  };
}

/** A charge with no name would be dropped on save, taking its money with it. */
function labelMissing(m: ManualDraft): boolean {
  return m.label.trim() === '' && (parseManual(m.amount) ?? 0) !== 0;
}

/** What the drafts change, block by block, and whether they can be sent. */
interface Review {
  count: number;
  invalid: boolean;
  carriage: boolean;
  services: boolean;
  levy: boolean;
  tax: boolean;
}

function reviewOf(line: InvoiceLineDto, rows: Rows, d: Drafts): Review {
  // A value that cannot be read counts as a change: it no longer says what was saved.
  const moved = (p: InvoicePriceLineDto) => {
    const v = d.amounts[p.key];
    return v !== undefined && parseAmount(v) !== round2(p.amount);
  };
  const carriage = rows.carriage.filter(moved).length;
  const services = rows.services.filter(moved).length;
  const kept = new Set(d.manual.map((m) => m.origin?.id));
  // A new row counts once it would reach the payload or cannot be read; a blank one changes nothing.
  const manual =
    d.manual.filter((m) =>
      m.origin === null
        ? m.label.trim() !== '' || parseManual(m.amount) !== 0
        : m.label.trim() !== m.origin.label ||
          parseManual(m.amount) !== round2(m.origin.amount),
    ).length + rows.manual.filter((p) => !kept.has(p.id)).length;
  const levy = parsePct(d.levyPct) !== round2(line.levyPct);
  const tax = parsePct(d.taxPct) !== round2(line.taxPct);
  const invalid =
    Object.values(d.amounts).some((v) => parseAmount(v) === null) ||
    d.manual.some((m) => parseManual(m.amount) === null || labelMissing(m)) ||
    parsePct(d.levyPct) === null ||
    parsePct(d.taxPct) === null;

  return {
    count: carriage + services + manual + Number(levy) + Number(tax),
    invalid,
    carriage: carriage > 0,
    services: services + manual > 0,
    levy,
    tax,
  };
}

/*
 * The one edit request for everything changed.
 *
 * The endpoint reads an absent field as "leave it alone", so only the blocks
 * that moved are sent. Within a block it is all or nothing: the carriage rows
 * together, and the services with the manual lines, because the manual list is
 * replaced whole — that is how a removed line is said.
 */
function payloadOf(line: InvoiceLineDto, rows: Rows, d: Drafts, r: Review): EditInvoiceLinePayload {
  const amountOf = (p: InvoicePriceLineDto) => parseAmount(d.amounts[p.key] ?? '') ?? p.amount;
  const body: EditInvoiceLinePayload = {};
  if (r.carriage) {
    for (const p of rows.carriage) body[CARRIAGE_FIELD[p.kind as CarriageKind]] = amountOf(p);
  }
  if (r.services) {
    body.serviceAmounts = rows.services
      .filter((p) => p.editable)
      .map((p) => ({ key: p.key, amount: amountOf(p) }));
    body.manualLines = d.manual
      .filter((m) => m.label.trim() !== '')
      .map((m) => ({ label: m.label.trim(), amount: parseManual(m.amount) ?? 0 }));
  }
  if (r.levy) body.levyPct = parsePct(d.levyPct) ?? line.levyPct;
  if (r.tax) body.taxPct = parsePct(d.taxPct) ?? line.taxPct;
  return body;
}

/* ---------------------------------------------------------------- totals */

interface Totals {
  carriage: number;
  levy: number;
  subtotal: number;
  tax: number;
  total: number;
}

/** What the server last worked out. */
function storedTotals(line: InvoiceLineDto, rows: Rows): Totals {
  return {
    carriage: round2(sum(rows.carriage.map((p) => p.amount))),
    levy: line.levyAmount,
    subtotal: round2(line.grandTotal - line.taxAmount),
    tax: line.taxAmount,
    total: line.grandTotal,
  };
}

/*
 * The server's formula run over the drafts: levy on the carriage, services and
 * manual lines added after it, tax on the subtotal, rounded at every step as
 * the server rounds. A value that cannot be read keeps its saved amount here;
 * the field itself is flagged.
 */
function liveTotals(line: InvoiceLineDto, rows: Rows, d: Drafts): Totals {
  const charged = (p: InvoicePriceLineDto) => {
    const v = d.amounts[p.key];
    return v === undefined ? p.amount : (parseAmount(v) ?? p.amount);
  };
  const carriage = serverRound2(sum(rows.carriage.map(charged)));
  const services = serverRound2(
    sum(rows.services.map(charged)) +
      sum(d.manual.filter((m) => m.label.trim() !== '').map((m) => parseManual(m.amount) ?? 0)),
  );
  const levy = serverRound2((carriage * (parsePct(d.levyPct) ?? line.levyPct)) / 100);
  const subtotal = serverRound2(carriage + services + levy);
  const tax = serverRound2((subtotal * (parsePct(d.taxPct) ?? line.taxPct)) / 100);
  return { carriage, levy, subtotal, tax, total: serverRound2(subtotal + tax) };
}

/* ------------------------------------------------------------- component */

export interface PriceTabProps {
  line: InvoiceLineDto;
  /** False once the invoice is approved: everything goes read-only. */
  editable: boolean;
  busy: boolean;
  /** Choosing the card or the quoted price for a row is an admin's call. */
  isAdmin: boolean;
  onSave: (body: EditInvoiceLinePayload) => void;
  /** Charge one row of a quoted job from the rate card or the quote. */
  onSwitchSource: (key: string, source: Side) => void;
}

const TD = 'px-2 py-2.5 align-middle text-[13px] text-foreground';
const SUM_TD = 'px-2 py-[5px] align-middle text-[13px] text-muted-foreground';
const TOTAL_TD = 'border-t border-border px-2 py-2.5 align-middle text-[14px] font-bold text-foreground';
const DIVIDER = 'border-b border-[#EEEEF6]';
const NUM_CELL = cn(NUM, 'whitespace-nowrap text-right text-foreground');
/** The compact inputs inside the table. */
const FIELD = 'h-[30px] rounded-lg bg-white px-2 text-[13px] text-foreground md:text-[13px]';
const INVALID = 'border-destructive ring-[3px] ring-destructive/20';

export function PriceTab({ line, editable, busy, isAdmin, onSave, onSwitchSource }: PriceTabProps) {
  const [drafts, setDrafts] = useState(() => draftsOf(line));
  const [draftsFor, setDraftsFor] = useState(line);
  const [notesOpen, setNotesOpen] = useState(false);
  const newRows = useRef(0);

  // A different job, or this one after a save or a switch: the server's numbers win.
  if (draftsFor !== line) {
    setDraftsFor(line);
    setDrafts(draftsOf(line));
  }

  const rows = rowsOf(line);
  /*
   * A job is shown as quoted when it is priced from its quote, or when it has
   * one and the server sent prices to compare. A job switched to the rate card
   * keeps its quote but carries no comparison, and three columns of dashes
   * would say nothing.
   */
  const quoted =
    line.priceSource === 'QUOTE' ||
    (line.quote !== null &&
      line.priceLines.some((p) => p.cardAmount !== null || p.quotedAmount !== null));
  // The server only switches a row on a job priced from its quote.
  const canSwitch = editable && isAdmin && line.priceSource === 'QUOTE';
  const cols = quoted ? 5 : 2;

  const review = editable ? reviewOf(line, rows, drafts) : null;
  const dirty = review !== null && review.count > 0;
  const totals = dirty ? liveTotals(line, rows, drafts) : storedTotals(line, rows);
  const levyPct = dirty ? (parsePct(drafts.levyPct) ?? line.levyPct) : line.levyPct;
  // A levy row with nothing on it is left out, unless one can be added here.
  const showLevy = rows.levy !== undefined || line.levyPct > 0 || editable;

  const cardCarriage = sumOrNull(rows.carriage.map((p) => p.cardAmount));
  const quotedCarriage = sumOrNull(rows.carriage.map((p) => p.quotedAmount));
  // Hand-added lines are on neither the card nor the quote (the server stores them with no card/quoted amount), and the card/quoted totals leave them out too.
  const cardSubtotal = sumOrNull([
    cardCarriage,
    rows.levy ? rows.levy.cardAmount : 0,
    ...rows.services.map((p) => p.cardAmount),
  ]);
  const quotedSubtotal = sumOrNull([
    quotedCarriage,
    rows.levy ? rows.levy.quotedAmount : 0,
    ...rows.services.map((p) => p.quotedAmount),
  ]);

  const setAmount = (key: string, v: string) =>
    setDrafts((d) => ({ ...d, amounts: { ...d.amounts, [key]: v } }));
  const setManual = (uid: string, patch: Partial<Pick<ManualDraft, 'label' | 'amount'>>) =>
    setDrafts((d) => ({
      ...d,
      manual: d.manual.map((m) => (m.uid === uid ? { ...m, ...patch } : m)),
    }));
  const removeManual = (uid: string) =>
    setDrafts((d) => ({ ...d, manual: d.manual.filter((m) => m.uid !== uid) }));
  const addManual = () => {
    newRows.current += 1;
    const uid = `new-${newRows.current}`;
    setDrafts((d) => ({
      ...d,
      manual: [...d.manual, { uid, label: '', amount: '0.00', origin: null }],
    }));
  };

  const from = (p: InvoicePriceLineDto | undefined, kind: PriceLineKindDto) => (
    <PriceFrom
      p={p}
      kind={kind}
      canSwitch={canSwitch}
      busy={busy}
      dirty={dirty}
      onSwitch={onSwitchSource}
    />
  );

  const priceRow = (p: InvoicePriceLineDto) => {
    const draft = editable && p.editable ? drafts.amounts[p.key] : undefined;
    return (
      <LineRows
        key={p.id}
        quoted={quoted}
        item={<RowName label={p.label} service={p.kind === 'SERVICE'} />}
        card={p.cardAmount}
        quote={p.quotedAmount}
        charged={
          draft !== undefined ? (
            <AmountInput
              label={p.label}
              value={draft}
              card={p.cardAmount}
              onChange={(v) => setAmount(p.key, v)}
            />
          ) : (
            <Amount value={p.amount} card={p.cardAmount} />
          )
        }
        from={from(p, p.kind)}
        detail={detailOf(p.detail, p)}
      />
    );
  };

  const manualRow = (m: ManualDraft) => {
    const card = m.origin?.cardAmount ?? null;
    return (
      <LineRows
        key={m.uid}
        quoted={quoted}
        item={
          <span className="flex items-center gap-1.5">
            <Input
              value={m.label}
              placeholder="What is this for?"
              aria-invalid={labelMissing(m) || undefined}
              onChange={(e) => setManual(m.uid, { label: e.target.value })}
              className={cn(FIELD, 'min-w-[120px]', labelMissing(m) && INVALID)}
            />
            <IconButton
              size="sm"
              aria-label="Remove this line"
              className="shrink-0 text-muted-foreground hover:text-destructive"
              onClick={() => removeManual(m.uid)}
            >
              <Icon name="x" size={13} />
            </IconButton>
          </span>
        }
        card={card}
        quote={m.origin?.quotedAmount ?? null}
        charged={
          <AmountInput
            label="Amount"
            value={m.amount}
            card={card}
            min={-MAX_AMOUNT}
            onChange={(v) => setManual(m.uid, { amount: v })}
          />
        }
        from={from(m.origin ?? undefined, 'MANUAL')}
        detail={m.origin ? detailOf(m.origin.detail, m.origin) : null}
      />
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-[18px] pb-[18px] pt-4">
        {editable && (
          <p className="mb-1.5 text-[12px] text-muted-foreground">
            Type in Charged to change a price, then save.
          </p>
        )}

        <div className="overflow-x-auto">
          <table className="w-full border-separate border-spacing-0">
            <thead>
              <tr>
                <th className={T_TH}>Item</th>
                {quoted && <th className={cn(T_TH, 'text-right')}>Rate card</th>}
                {quoted && <th className={cn(T_TH, 'text-right')}>Quoted</th>}
                <th className={cn(T_TH, 'text-right')}>Charged</th>
                {quoted && <th className={T_TH}>Price from</th>}
              </tr>
            </thead>
            <tbody>
              {rows.carriage.map(priceRow)}

              <SumRow
                quoted={quoted}
                label={
                  <>
                    Carriage <span className="text-muted-foreground">(base + distance + waiting)</span>
                  </>
                }
                card={cardCarriage}
                quote={quotedCarriage}
                charged={<InputAligned on={editable}>{fmt(totals.carriage)}</InputAligned>}
              />

              {showLevy && (
                <LineRows
                  quoted={quoted}
                  item={
                    <span className="flex items-center gap-1.5 font-semibold text-foreground">
                      Levy
                      {editable ? (
                        <PctInput
                          label="Levy %"
                          value={drafts.levyPct}
                          onChange={(v) => setDrafts((d) => ({ ...d, levyPct: v }))}
                        />
                      ) : (
                        <Chip tone="same">{pct(line.levyPct)}</Chip>
                      )}
                    </span>
                  }
                  card={rows.levy?.cardAmount ?? null}
                  quote={rows.levy?.quotedAmount ?? null}
                  charged={
                    <InputAligned on={editable}>
                      <Amount value={totals.levy} card={rows.levy?.cardAmount ?? null} />
                    </InputAligned>
                  }
                  from={from(rows.levy, 'LEVY')}
                  detail={detailOf(
                    `${pct(levyPct)} of the carriage ${money(totals.carriage)} = ${money(totals.levy)} · added before services · tax is worked out after it`,
                    rows.levy,
                  )}
                />
              )}

              {rows.services.map(priceRow)}
              {/* Hand-added lines are drafts while the invoice is open, so they
                  can be renamed and removed; once it is closed they are rows
                  like any other. */}
              {editable ? drafts.manual.map(manualRow) : rows.manual.map(priceRow)}
              {editable && (
                <tr>
                  <td colSpan={cols} className="px-2 py-1.5">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-primary"
                      disabled={busy}
                      leadingIcon={<Icon name="plus" size={13} />}
                      onClick={addManual}
                    >
                      Add price line
                    </Button>
                  </td>
                </tr>
              )}

              <SumRow
                quoted={quoted}
                label="Subtotal"
                card={cardSubtotal}
                quote={quotedSubtotal}
                charged={fmt(totals.subtotal)}
              />

              <SumRow
                quoted={quoted}
                label={
                  editable ? (
                    <span className="inline-flex items-center gap-1.5">
                      Tax
                      <PctInput
                        label="Tax %"
                        value={drafts.taxPct}
                        onChange={(v) => setDrafts((d) => ({ ...d, taxPct: v }))}
                      />
                    </span>
                  ) : (
                    `Tax ${pct(line.taxPct)}`
                  )
                }
                card={rows.tax?.cardAmount ?? null}
                quote={rows.tax?.quotedAmount ?? null}
                charged={fmt(totals.tax)}
                from={<SourceText source={rows.tax?.source ?? null} kind="TAX" />}
              />

              <tr>
                <td className={TOTAL_TD}>Total</td>
                {quoted && <td className={cn(TOTAL_TD, NUM_CELL)}>{maybe(line.cardGrandTotal)}</td>}
                {quoted && (
                  <td className={cn(TOTAL_TD, NUM_CELL)}>{maybe(line.quotedGrandTotal)}</td>
                )}
                <td className={cn(TOTAL_TD, NUM_CELL, 'text-[15px]')}>{money(totals.total)}</td>
                {quoted && <td className={TOTAL_TD} />}
              </tr>
            </tbody>
          </table>
        </div>

        {/* The server's own working, for when a number needs defending. Closed
            by default: most people came to read a price, not audit it. */}
        {line.ratingNotes && (
          <div className="mt-[18px] rounded-[11px] border border-border bg-muted">
            <button
              type="button"
              aria-expanded={notesOpen}
              onClick={() => setNotesOpen((o) => !o)}
              className="flex w-full items-center gap-[7px] px-3 py-[9px] text-left text-[13px] font-semibold text-foreground"
            >
              <Icon
                name="chevronRight"
                size={15}
                className={cn('shrink-0 transition-transform', notesOpen && 'rotate-90')}
              />
              Rating notes
            </button>
            {notesOpen && (
              <pre className="m-0 whitespace-pre-wrap pb-3 pl-[34px] pr-3 font-mono text-[12px] text-[#45455C]">
                {line.ratingNotes}
              </pre>
            )}
          </div>
        )}
      </div>

      {review && dirty && (
        <div className="flex items-center gap-2.5 border-t border-border bg-[#FFFBEB] px-[18px] py-2.5">
          <span role="status" className="flex-1 text-[12.5px] font-semibold text-[#92400E]">
            {`${review.count} unsaved change${review.count === 1 ? '' : 's'}${
              review.invalid ? ' · fix the highlighted values' : ''
            }`}
          </span>
          <Button variant="utility" size="sm" onClick={() => setDrafts(draftsOf(line))}>
            Discard
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={busy || review.invalid}
            onClick={() => onSave(payloadOf(line, rows, drafts, review))}
          >
            Save changes
          </Button>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------- fragments */

/** A price that may not exist on one side (no card, not in the quote). */
function maybe(n: number | null): ReactNode {
  return n === null ? <span className="text-muted-foreground">—</span> : fmt(n);
}

/**
 * What sits under a row: the server's working for it, and — while the row is
 * charged from the quote — the quote's reason for differing from the card. Once
 * the row is charged from elsewhere the reason no longer explains anything.
 */
function detailOf(text: string | null, p: InvoicePriceLineDto | undefined): ReactNode {
  const reason =
    p && p.source === 'QUOTE' && p.reason
      ? `Quote reason: “${p.reason}”${p.reasonBy ? ` — ${p.reasonBy}` : ''}`
      : null;
  if (!text && !reason) return null;
  return (
    <>
      {text && <p className="text-[12px] text-muted-foreground">{text}</p>}
      {reason && (
        <p className={cn('flex items-center gap-[5px] text-[12px] text-[#6D5A10]', text && 'mt-1')}>
          <Icon name="note" size={12} className="shrink-0" />
          {reason}
        </p>
      )}
    </>
  );
}

/** One price: its main row, and its working on a full-width row beneath when it has any. */
function LineRows({
  quoted,
  item,
  card,
  quote,
  charged,
  from,
  detail,
}: {
  quoted: boolean;
  item: ReactNode;
  card: number | null;
  quote: number | null;
  charged: ReactNode;
  from: ReactNode;
  detail: ReactNode;
}) {
  const hasDetail = detail !== null && detail !== undefined;
  const td = cn(TD, hasDetail ? 'pb-[3px]' : DIVIDER);
  return (
    <>
      <tr>
        <td className={cn(td, 'whitespace-normal')}>{item}</td>
        {quoted && <td className={cn(td, NUM_CELL, 'text-muted-foreground')}>{maybe(card)}</td>}
        {quoted && <td className={cn(td, NUM_CELL)}>{maybe(quote)}</td>}
        <td className={cn(td, NUM_CELL)}>{charged}</td>
        {quoted && <td className={cn(td, 'whitespace-nowrap')}>{from}</td>}
      </tr>
      {hasDetail && (
        <tr>
          <td colSpan={quoted ? 5 : 2} className={cn('px-2 pb-2.5 pt-0 whitespace-normal', DIVIDER)}>
            {detail}
          </td>
        </tr>
      )}
    </>
  );
}

/** Carriage, Subtotal and Tax: worked out from the rows above, so set quieter. */
function SumRow({
  quoted,
  label,
  card,
  quote,
  charged,
  from,
}: {
  quoted: boolean;
  label: ReactNode;
  card: number | null;
  quote: number | null;
  charged: ReactNode;
  from?: ReactNode;
}) {
  return (
    <tr>
      <td className={SUM_TD}>{label}</td>
      {quoted && <td className={cn(SUM_TD, NUM_CELL)}>{maybe(card)}</td>}
      {quoted && <td className={cn(SUM_TD, NUM_CELL)}>{maybe(quote)}</td>}
      <td className={cn(SUM_TD, NUM_CELL)}>{charged}</td>
      {quoted && <td className={SUM_TD}>{from}</td>}
    </tr>
  );
}

function RowName({ label, service }: { label: string; service?: boolean }) {
  return (
    <span className="flex items-center gap-1.5 font-semibold text-foreground">
      {label}
      {service && <Chip tone="same">Service</Chip>}
    </span>
  );
}

/** A charged amount as text, in the primary colour when it is not the card's price. */
function Amount({ value, card }: { value: number; card: number | null }) {
  return (
    <span className={cn(differs(value, card) && 'font-semibold text-primary')}>{fmt(value)}</span>
  );
}

/** Text among the Charged inputs: ends where an input's digits end (8px padding + 1px border), as `.levy-val` does in the mockup. */
function InputAligned({ on, children }: { on: boolean; children: ReactNode }) {
  return on ? <span className="inline-block w-[92px] pr-[9px] text-right">{children}</span> : <>{children}</>;
}

function AmountInput({
  label,
  value,
  card,
  min = 0,
  onChange,
}: {
  label: string;
  value: string;
  card: number | null;
  /** The lowest amount accepted: zero, except on a hand-added line, which may be a credit. */
  min?: number;
  onChange: (v: string) => void;
}) {
  const parsed = parseAmount(value, min);
  return (
    <Input
      align="right"
      inputMode="decimal"
      aria-label={label}
      aria-invalid={parsed === null || undefined}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cn(
        FIELD,
        NUM,
        'ml-auto w-[92px]',
        differs(parsed, card) && 'font-semibold text-primary',
        parsed === null && INVALID,
      )}
    />
  );
}

/** The levy's or the tax's rate: the one part of either that can be changed. */
function PctInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const invalid = parsePct(value) === null;
  return (
    <span className="inline-flex items-center gap-1 font-normal">
      <Input
        align="right"
        inputMode="decimal"
        aria-label={label}
        aria-invalid={invalid || undefined}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn(FIELD, NUM, 'w-16', invalid && INVALID)}
      />
      <span className="text-muted-foreground">%</span>
    </span>
  );
}

const SOURCE_TEXT = {
  QUOTE: { text: 'Quote', tone: 'text-primary' },
  CARD: { text: 'Rate card', tone: 'text-[#45455C]' },
  HAND: { text: 'Set by hand', tone: 'text-[#92400E]' },
  AUTO: { text: 'Automatic', tone: 'text-muted-foreground' },
} as const;

/** Where a row is charged from, as words. Levy and tax with no side are worked out. */
function SourceText({ source, kind }: { source: Side | null; kind: PriceLineKindDto }) {
  const { text, tone } =
    SOURCE_TEXT[source ?? (kind === 'LEVY' || kind === 'TAX' ? 'AUTO' : 'HAND')];
  return <span className={cn('text-[12px] font-semibold', tone)}>{text}</span>;
}

/*
 * The Price from cell. An admin on an open, quoted job gets a Card / Quote
 * switch on the rows that have both sides; everyone else reads where the
 * charge comes from.
 */
function PriceFrom({
  p,
  kind,
  canSwitch,
  busy,
  dirty,
  onSwitch,
}: {
  p: InvoicePriceLineDto | undefined;
  kind: PriceLineKindDto;
  canSwitch: boolean;
  busy: boolean;
  dirty: boolean;
  onSwitch: (key: string, side: Side) => void;
}) {
  if (!p || !canSwitch || !SWITCHABLE.includes(p.kind)) {
    return <SourceText source={p?.source ?? null} kind={kind} />;
  }
  return (
    <div>
      <div className="inline-flex rounded-lg border border-border bg-muted p-0.5">
        <SideButton p={p} side="CARD" busy={busy} dirty={dirty} onSwitch={onSwitch} />
        <SideButton p={p} side="QUOTE" busy={busy} dirty={dirty} onSwitch={onSwitch} />
      </div>
      {/* Typed over by hand: neither side is charged, and either can be put back. */}
      {p.source === null && TYPEABLE.includes(p.kind) && (
        <div>
          <span className="mt-[5px] inline-block rounded-[5px] bg-[#FEF3C7] px-1.5 py-px text-[11px] font-bold text-[#92400E]">
            Set by hand
          </span>
        </div>
      )}
    </div>
  );
}

/*
 * One half of the Card / Quote switch. A side with no price for the row is
 * refused with its reason, and so is every switch while typed changes are
 * unsaved: switching reprices the row on the server and would throw them away.
 */
function SideButton({
  p,
  side,
  busy,
  dirty,
  onSwitch,
}: {
  p: InvoicePriceLineDto;
  side: Side;
  busy: boolean;
  dirty: boolean;
  onSwitch: (key: string, side: Side) => void;
}) {
  const amount = side === 'CARD' ? p.cardAmount : p.quotedAmount;
  const missing =
    amount === null ? (side === 'CARD' ? 'No rate card price' : 'Not in the quote') : null;
  const pressed = p.source === side;
  return (
    <button
      type="button"
      aria-label={side === 'CARD' ? 'Use card price' : 'Use quoted price'}
      aria-pressed={pressed}
      title={missing ?? (dirty ? 'Save or discard your changes first' : undefined)}
      disabled={missing !== null || busy || dirty}
      onClick={() => {
        if (!pressed) onSwitch(p.key, side);
      }}
      className={cn(
        'rounded-md px-[9px] py-1 text-[11.5px] font-semibold text-muted-foreground disabled:cursor-not-allowed disabled:opacity-45',
        pressed
          ? 'bg-white text-foreground shadow-[0_1px_2px_rgba(26,26,46,.14)]'
          : 'enabled:hover:text-foreground',
        pressed && side === 'QUOTE' && 'text-primary',
      )}
    >
      {side === 'CARD' ? 'Card' : 'Quote'}
    </button>
  );
}
