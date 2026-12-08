import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Button, Card, Checkbox, DataTable, Icon, Input, Modal, Select, Tabs, type ColumnDef } from '@/ui';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  api,
  type QuoteChangesGroupBy,
  type QuoteChangesRowDto,
  type QuoteGapGroupDto,
  type QuoteSummaryDto,
  type QuoteVsInvoiceClientDto,
  type QuoteVsInvoiceJobDto,
  type SavedQuotesParams,
} from '@/lib/api';
import { money, signedMoney, when } from '@/features/quotes/format';
import { SavedQuoteView } from '@/features/quotes/components/SavedQuoteView';
import { QuoteVersionsList } from '@/features/quotes/components/QuoteVersionsList';
import { PriceLogList } from '@/features/quotes/components/PriceLogList';
import { RANGES, rangeFor, type RangeKey } from './dateRanges';
import { Pager } from './components/Pager';

/*
 * Finance → Quotes. Four read-only reports over saved quotes for one
 * business-day range: who changed prices and by how much, which rate cards
 * are missing, how quotes compared with what was invoiced, and the quotes
 * themselves. Every figure is tax-inclusive, because a quote total is.
 *
 * Only the active tab is mounted, so only its report is fetched.
 */

type TabKey = 'changes' | 'gaps' | 'vs-invoice' | 'saved';

const TABS: { value: TabKey; label: string }[] = [
  { value: 'changes', label: 'Price changes' },
  { value: 'gaps', label: 'Rate card gaps' },
  { value: 'vs-invoice', label: 'Quote vs invoice' },
  { value: 'saved', label: 'Saved quotes' },
];

/*
 * The invoice presets, minus the two the reports cannot take: `last24` sends a
 * timestamp where these endpoints want a day, and `all` is wider than the
 * server's one-year cap.
 */
const PRESETS = RANGES.filter((r) => r.value !== 'last24' && r.value !== 'all');

const PAGE_SIZE = 50;

interface Range {
  from: string;
  to: string;
}

/** What the quote modal is asked to open; `version` is unknown when opened from a gap. */
interface OpenQuote {
  id: string;
  ref: string;
  version: number | null;
}

const day = (iso: string) => iso.slice(0, 10);

const TABLE_WRAP = 'overflow-x-auto rounded-xl border bg-card';
const LABEL = 'font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground';
const NUM = 'tabular-nums';

export function QuotesPage() {
  const [tab, setTab] = useState<TabKey>('changes');
  const [preset, setPreset] = useState<RangeKey>('last30');
  const [range, setRange] = useState<Range>(() => rangeFor('last30'));
  const [openQuote, setOpenQuote] = useState<OpenQuote | null>(null);

  const rangeError = !range.from || !range.to
    ? 'Pick both a start and an end date.'
    : range.from > range.to
      ? 'The start date must not be after the end date.'
      : null;

  // One object per range, so the query keys below only move when the range does.
  const params = useMemo<Range>(() => ({ from: range.from, to: range.to }), [range.from, range.to]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 pt-3 pb-2 sm:px-4 sm:pt-4">
        <h1 className="font-display text-[22px] font-bold tracking-tight text-foreground">Quotes</h1>
        <span className="font-mono text-[11px] text-muted-foreground">All figures include tax.</span>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-2 px-3 pb-3 pt-1 sm:px-4">
        <Tabs items={TABS} value={tab} onChange={(v) => setTab(v as TabKey)} />

        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1">
            <span className={LABEL}>Range</span>
            <Select
              aria-label="Range"
              value={preset}
              onChange={(e) => {
                const key = e.target.value as RangeKey;
                setPreset(key);
                if (key !== 'custom') setRange(rangeFor(key));
              }}
              options={PRESETS.map((r) => ({ value: r.value, label: r.label }))}
              style={{ width: 160 }}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className={LABEL}>From</span>
            <Input
              type="date"
              aria-label="From"
              value={range.from}
              onChange={(e) => {
                const from = e.target.value;
                setPreset('custom');
                setRange((r) => ({ ...r, from }));
              }}
              style={{ width: 150 }}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className={LABEL}>To</span>
            <Input
              type="date"
              aria-label="To"
              value={range.to}
              onChange={(e) => {
                const to = e.target.value;
                setPreset('custom');
                setRange((r) => ({ ...r, to }));
              }}
              style={{ width: 150 }}
            />
          </label>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto p-3 pt-0 sm:p-4 sm:pt-0">
        {rangeError ? (
          <p className="py-6 text-center text-[12px] text-destructive">{rangeError}</p>
        ) : tab === 'changes' ? (
          <ChangesTab params={params} />
        ) : tab === 'gaps' ? (
          <GapsTab params={params} onOpenQuote={setOpenQuote} />
        ) : tab === 'vs-invoice' ? (
          <VsInvoiceTab params={params} onOpenQuote={setOpenQuote} />
        ) : (
          <SavedTab params={params} onOpenQuote={setOpenQuote} />
        )}
      </div>

      {/* Keyed, so opening another quote starts from that quote, not the last one's version pick. */}
      {openQuote && <QuoteModal key={openQuote.id} initial={openQuote} onClose={() => setOpenQuote(null)} />}
    </div>
  );
}

/* ----------------------------------------------------------- shared bits */

interface QueryLike {
  isPending: boolean;
  isError: boolean;
  isFetching: boolean;
  error: Error | null;
  refetch: () => unknown;
}

/** Loading and error lines for a report; `null` once there is data to show. */
function reportStatus({ query, what }: { query: QueryLike; what: string }): ReactNode {
  if (query.isPending) {
    return <p className="py-6 text-center text-[12px] text-muted-foreground">Loading…</p>;
  }
  if (query.isError) {
    return (
      <div className="flex flex-wrap items-center justify-center gap-2 py-6 text-center text-[12px]">
        <span className="text-destructive">{query.error?.message ?? `Could not load ${what}.`}</span>
        <Button variant="ghost" size="sm" disabled={query.isFetching} onClick={() => void query.refetch()}>
          {query.isFetching ? 'Retrying…' : 'Retry'}
        </Button>
      </div>
    );
  }
  return null;
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <h2 className={`${LABEL} mb-2`}>{children}</h2>;
}

/** Pointer and focus ring for a row that opens a quote; table rows already tint on hover. */
const OPEN_ROW =
  'cursor-pointer outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50';

/**
 * Makes a whole row open its quote, by click or by Enter/Space while the row
 * itself has focus. Buttons and links inside the row stop their own clicks, and
 * a key pressed on them is theirs, so nothing opens twice.
 */
function openRow(open: () => void) {
  return {
    tabIndex: 0,
    onClick: open,
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      open();
    },
  };
}

const alignClass = (a?: 'left' | 'right' | 'center') =>
  a === 'right' ? 'text-right' : a === 'center' ? 'text-center' : undefined;

/**
 * DataTable's markup with every row opening its quote. DataTable takes no row
 * handler, so the two lists that open a quote render through this instead.
 */
function OpenableTable<Row>({
  columns,
  rows,
  rowKey,
  emptyText,
  onOpen,
}: {
  columns: ColumnDef<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string;
  emptyText: string;
  onOpen: (row: Row) => void;
}) {
  return (
    <div>
      <Table>
        <TableHeader>
          <TableRow>
            {columns.map((c) => (
              <TableHead key={c.key} className={alignClass(c.align)} style={c.width ? { width: c.width } : undefined}>
                {c.header ?? c.key}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={columns.length} className="h-24 text-center text-muted-foreground">
                {emptyText}
              </TableCell>
            </TableRow>
          ) : (
            rows.map((row) => (
              <TableRow key={rowKey(row)} className={OPEN_ROW} {...openRow(() => onOpen(row))}>
                {columns.map((c) => (
                  <TableCell key={c.key} className={alignClass(c.align)}>
                    {c.render ? c.render(row) : String((row as Record<string, unknown>)[c.key] ?? '')}
                  </TableCell>
                ))}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}

/* ---------------------------------------------------------- Price changes */

const GROUPS: { value: QuoteChangesGroupBy; label: string }[] = [
  { value: 'operator', label: 'Operator' },
  { value: 'client', label: 'Customer' },
  { value: 'level', label: 'Service level' },
  { value: 'field', label: 'Value changed' },
];

const TOTAL_KEY = '__total';

function ChangesTab({ params }: { params: Range }) {
  const [groupBy, setGroupBy] = useState<QuoteChangesGroupBy>('operator');
  const q = useMemo(() => ({ ...params, groupBy }), [params, groupBy]);
  const report = useQuery({
    queryKey: ['quote-report', 'changes', q],
    queryFn: () => api.quoteReportChanges(q),
  });

  const rows: QuoteChangesRowDto[] = useMemo(() => {
    const d = report.data;
    if (!d || d.rows.length === 0) return [];
    // DataTable has no footer, so the totals ride as a synthetic last row.
    return [...d.rows, { key: TOTAL_KEY, label: 'Total', ...d.totals }];
  }, [report.data]);

  const columns: ColumnDef<QuoteChangesRowDto>[] = [
    { key: 'label', header: 'Name', render: (r) => r.label },
    { key: 'quotes', header: 'Quotes', align: 'right', width: 90, render: (r) => <span className={NUM}>{r.quotes}</span> },
    {
      key: 'changedQuotes',
      header: 'Changed',
      align: 'right',
      width: 90,
      render: (r) => <span className={NUM}>{r.changedQuotes}</span>,
    },
    { key: 'changes', header: 'Changes', align: 'right', width: 90, render: (r) => <span className={NUM}>{r.changes}</span> },
    {
      key: 'delta',
      header: '± vs card',
      align: 'right',
      width: 120,
      render: (r) => <span className={NUM}>{signedMoney(r.delta)}</span>,
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      <label className="flex flex-col gap-1 self-start">
        <span className={LABEL}>Group by</span>
        <Select
          aria-label="Group by"
          value={groupBy}
          onChange={(e) => setGroupBy(e.target.value as QuoteChangesGroupBy)}
          options={GROUPS}
          style={{ width: 180 }}
        />
      </label>
      {reportStatus({ query: report, what: 'the price changes' }) ?? (
        <div className={TABLE_WRAP}>
          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(r) => r.key}
            rowClassName={(r) => (r.key === TOTAL_KEY ? 'font-semibold' : undefined)}
            emptyText="No quotes in this period."
          />
        </div>
      )}
    </div>
  );
}

/* --------------------------------------------------------- Rate card gaps */

function GapsTab({ params, onOpenQuote }: { params: Range; onOpenQuote: (q: OpenQuote) => void }) {
  const report = useQuery({
    queryKey: ['quote-report', 'gaps', params],
    queryFn: () => api.quoteReportGaps(params),
  });

  const status = reportStatus({ query: report, what: 'the rate card gaps' });
  if (status) return status;
  const groups: QuoteGapGroupDto[] = report.data?.groups ?? [];
  if (groups.length === 0) {
    return (
      <p className="py-6 text-center text-[12px] text-muted-foreground">
        Every saved quote in this period matched a rate card.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {groups.map((g) => (
        <Card key={g.reasonCode} title={`${g.label} · ${g.count}`}>
          <ul className="flex flex-col divide-y">
            {g.items.map((item) => {
              const open = () => onOpenQuote({ id: item.lastQuoteId, ref: item.lastQuoteRef, version: null });
              return (
                <li
                  key={item.key}
                  className={`flex flex-col gap-0.5 py-2 first:pt-0 last:pb-0 transition-colors hover:bg-muted/50 ${OPEN_ROW}`}
                  {...openRow(open)}
                >
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
                    <span className="font-medium text-foreground">{item.label}</span>
                    <span className={`${NUM} font-mono text-[12px] text-muted-foreground`}>{item.count}</span>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        open();
                      }}
                    >
                      last {item.lastQuoteRef}
                    </Button>
                  </div>
                  <span className="text-[12px] text-muted-foreground">{item.hint}</span>
                </li>
              );
            })}
          </ul>
        </Card>
      ))}
    </div>
  );
}

/* ------------------------------------------------------- Quote vs invoice */

function VsInvoiceTab({ params, onOpenQuote }: { params: Range; onOpenQuote: (q: OpenQuote) => void }) {
  const [clientId, setClientId] = useState('');
  const clients = useQuery({ queryKey: ['clients'], queryFn: () => api.listClients() });
  const q = useMemo(() => ({ ...params, ...(clientId ? { clientId } : {}) }), [params, clientId]);
  const report = useQuery({
    queryKey: ['quote-report', 'vs-invoice', q],
    queryFn: () => api.quoteReportVsInvoice(q),
  });

  const clientColumns: ColumnDef<QuoteVsInvoiceClientDto>[] = [
    { key: 'clientName', header: 'Customer', render: (r) => r.clientName },
    { key: 'jobs', header: 'Jobs', align: 'right', width: 80, render: (r) => <span className={NUM}>{r.jobs}</span> },
    { key: 'quoted', header: 'Quoted', align: 'right', width: 120, render: (r) => <span className={NUM}>{money(r.quoted)}</span> },
    {
      key: 'invoiced',
      header: 'Invoiced',
      align: 'right',
      width: 120,
      render: (r) => <span className={NUM}>{money(r.invoiced)}</span>,
    },
    {
      key: 'diff',
      header: 'Difference',
      align: 'right',
      width: 120,
      render: (r) => <span className={NUM}>{signedMoney(r.diff)}</span>,
    },
  ];

  const openJob = (r: QuoteVsInvoiceJobDto) => onOpenQuote({ id: r.quoteId, ref: r.quoteRef, version: r.quoteVersion });

  const jobColumns: ColumnDef<QuoteVsInvoiceJobDto>[] = [
    { key: 'orderNo', header: 'Order', render: (r) => <span className="font-mono text-[12px]">{r.orderNo}</span> },
    { key: 'clientName', header: 'Customer', render: (r) => r.clientName },
    {
      key: 'quote',
      header: 'Quote',
      render: (r) => (
        <Button
          variant="ghost"
          size="sm"
          onClick={(e) => {
            e.stopPropagation();
            openJob(r);
          }}
        >
          {r.quoteRef} v{r.quoteVersion}
        </Button>
      ),
    },
    {
      key: 'invoice',
      header: 'Invoice',
      render: (r) => (
        <Link
          to={`/finance/invoices/${r.invoiceId}`}
          className="font-mono text-[12px] text-foreground underline-offset-2 hover:underline"
          onClick={(e) => e.stopPropagation()}
        >
          {r.invoiceNumber}
        </Link>
      ),
    },
    {
      key: 'invoiceDate',
      header: 'Date',
      render: (r) => <span className="font-mono text-[12px] text-muted-foreground">{day(r.invoiceDate)}</span>,
    },
    { key: 'quoted', header: 'Quoted', align: 'right', render: (r) => <span className={NUM}>{money(r.quoted)}</span> },
    { key: 'invoiced', header: 'Invoiced', align: 'right', render: (r) => <span className={NUM}>{money(r.invoiced)}</span> },
    { key: 'diff', header: 'Difference', align: 'right', render: (r) => <span className={NUM}>{signedMoney(r.diff)}</span> },
    {
      key: 'priceSource',
      header: 'Priced from',
      render: (r) => (r.priceSource === 'QUOTE' ? 'Quote' : 'Rate card'),
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      <label className="flex flex-col gap-1 self-start">
        <span className={LABEL}>Customer</span>
        <Select
          aria-label="Customer"
          value={clientId}
          onChange={(e) => setClientId(e.target.value)}
          options={[
            { value: '', label: 'All customers' },
            ...(clients.data ?? []).map((c) => ({ value: c.id, label: c.name })),
          ]}
          style={{ width: 220 }}
        />
      </label>

      {reportStatus({ query: report, what: 'quotes against invoices' }) ?? (
        <>
          <p className="text-[12px] text-muted-foreground">Quoted totals leave waiting out; invoiced totals include it.</p>
          <section>
            <SectionTitle>Customers</SectionTitle>
            <div className={TABLE_WRAP}>
              <DataTable
                columns={clientColumns}
                rows={report.data?.clients ?? []}
                rowKey={(r) => r.clientId ?? r.clientName}
                emptyText="No invoiced quotes in this period."
              />
            </div>
          </section>
          <section>
            <SectionTitle>Jobs</SectionTitle>
            <div className={TABLE_WRAP}>
              <OpenableTable
                columns={jobColumns}
                rows={report.data?.jobs ?? []}
                rowKey={(r) => r.lineId}
                emptyText="No invoiced quotes in this period."
                onOpen={openJob}
              />
            </div>
          </section>
        </>
      )}
    </div>
  );
}

/* ----------------------------------------------------------- Saved quotes */

type KindFilter = NonNullable<SavedQuotesParams['kind']>;
type MatchFilter = '' | NonNullable<SavedQuotesParams['match']>;

const KINDS: { value: KindFilter; label: string }[] = [
  { value: 'ALL', label: 'All' },
  { value: 'QUICK', label: 'Quick quotes' },
  { value: 'ORDER', label: 'Order quotes' },
];
const MATCHES: { value: MatchFilter; label: string }[] = [
  { value: '', label: 'All' },
  { value: 'MATCHED', label: 'Matched' },
  { value: 'NO_MATCH', label: 'No rate card' },
];

function SavedTab({ params, onOpenQuote }: { params: Range; onOpenQuote: (q: OpenQuote) => void }) {
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<KindFilter>('ALL');
  const [match, setMatch] = useState<MatchFilter>('');
  const [allVersions, setAllVersions] = useState(false);

  // A request per keystroke would page through results the operator is still typing past.
  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);

  // Any filter or range change starts again from page 1; remembered against the filters it was picked for.
  const filterKey = JSON.stringify([params.from, params.to, q, kind, match, allVersions]);
  const [paging, setPaging] = useState({ key: filterKey, page: 1 });
  const page = paging.key === filterKey ? paging.page : 1;

  const p = useMemo<SavedQuotesParams>(
    () => ({
      ...params,
      ...(q ? { q } : {}),
      kind,
      ...(match ? { match } : {}),
      allVersions,
      page,
    }),
    [params, q, kind, match, allVersions, page],
  );
  const list = useQuery({
    queryKey: ['saved-quotes', p],
    queryFn: () => api.listSavedQuotes(p),
    placeholderData: keepPreviousData,
  });

  const openSaved = (r: QuoteSummaryDto) => onOpenQuote({ id: r.id, ref: r.ref, version: r.version });

  const columns: ColumnDef<QuoteSummaryDto>[] = [
    {
      key: 'ref',
      header: 'Quote',
      render: (r) => (
        <Button
          variant="ghost"
          size="sm"
          onClick={(e) => {
            e.stopPropagation();
            openSaved(r);
          }}
        >
          {r.ref} v{r.version}
        </Button>
      ),
    },
    { key: 'clientName', header: 'Customer', render: (r) => r.clientName },
    { key: 'serviceLevelName', header: 'Level', render: (r) => r.serviceLevelName },
    {
      key: 'dropPostcode',
      header: 'Drop postcode',
      render: (r) => <span className="font-mono text-[12px]">{r.dropPostcode}</span>,
    },
    {
      key: 'orderNo',
      header: 'Order',
      render: (r) => <span className="font-mono text-[12px]">{r.orderNo ?? '—'}</span>,
    },
    { key: 'total', header: 'Total', align: 'right', render: (r) => <span className={NUM}>{money(r.total)}</span> },
    {
      key: 'vsCard',
      header: 'vs card',
      align: 'right',
      render: (r) =>
        r.cardTotal === null ? (
          <span className="text-muted-foreground" title={r.matchMessage ?? undefined}>
            No rate card
          </span>
        ) : (
          <span className={NUM}>{signedMoney(r.total - r.cardTotal)}</span>
        ),
    },
    { key: 'changeCount', header: 'Changes', align: 'right', render: (r) => <span className={NUM}>{r.changeCount}</span> },
    { key: 'createdBy', header: 'By', render: (r) => r.createdBy },
    {
      key: 'createdAt',
      header: 'When',
      render: (r) => <span className="whitespace-nowrap text-muted-foreground">{when(r.createdAt)}</span>,
    },
  ];

  const total = list.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / (list.data?.pageSize ?? PAGE_SIZE)));

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          icon={<Icon name="search" size={14} />}
          aria-label="Search quotes"
          placeholder="Quote, customer, postcode or order"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ width: 260 }}
        />
        <Select
          aria-label="Kind"
          value={kind}
          onChange={(e) => setKind(e.target.value as KindFilter)}
          options={KINDS}
          style={{ width: 150 }}
        />
        <Select
          aria-label="Match"
          value={match}
          onChange={(e) => setMatch(e.target.value as MatchFilter)}
          options={MATCHES}
          style={{ width: 150 }}
        />
        <Checkbox
          checked={allVersions}
          label="Show old versions"
          onChange={(e) => setAllVersions(e.target.checked)}
        />
      </div>

      {reportStatus({ query: list, what: 'the saved quotes' }) ?? (
        <div className={TABLE_WRAP}>
          <OpenableTable
            columns={columns}
            rows={list.data?.rows ?? []}
            rowKey={(r) => r.id}
            emptyText="No quotes in this period."
            onOpen={openSaved}
          />
          <Pager
            page={page}
            pageCount={pageCount}
            total={total}
            onPage={(n) => setPaging({ key: filterKey, page: n })}
          />
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ Quote modal */

function QuoteModal({ initial, onClose }: { initial: OpenQuote; onClose: () => void }) {
  const navigate = useNavigate();
  // Picking another version in the list opens that version here, read-only.
  const [shown, setShown] = useState<OpenQuote>(initial);
  const id = shown.id;
  const detail = useQuery({ queryKey: ['quote', id], queryFn: () => api.getQuote(id) });
  const quote = detail.data?.quote ?? null;

  const title = quote
    ? `Quote ${quote.ref} v${quote.version}`
    : shown.version !== null
      ? `Quote ${shown.ref} v${shown.version}`
      : `Quote ${shown.ref}`;

  const pickVersion = (versionId: string) => {
    const v = detail.data?.versions.find((x) => x.id === versionId);
    setShown({ id: versionId, ref: v?.ref ?? shown.ref, version: v?.version ?? null });
  };

  // Only the live version of a quick quote can be carried on; an old one stays history.
  const quickQuoteId = quote && quote.isCurrent && quote.consignmentId === null ? quote.id : null;

  return (
    <Modal
      open
      title={title}
      onClose={onClose}
      width={820}
      footer={
        quickQuoteId ? (
          <div className="flex justify-end">
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                onClose();
                navigate('/tasks', { state: { quickQuoteId } });
              }}
            >
              Open in Quick quote
            </Button>
          </div>
        ) : undefined
      }
    >
      {detail.isPending ? (
        <p className="text-sm text-muted-foreground">Loading quote…</p>
      ) : detail.isError ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-destructive">{detail.error?.message ?? 'Could not load the quote.'}</span>
          <Button variant="ghost" size="sm" disabled={detail.isFetching} onClick={() => void detail.refetch()}>
            {detail.isFetching ? 'Retrying…' : 'Retry'}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          <SavedQuoteView quote={detail.data.quote} />
          {detail.data.versions.length > 0 && (
            <section>
              <SectionTitle>Versions</SectionTitle>
              <QuoteVersionsList versions={detail.data.versions} selectedId={id} onSelect={pickVersion} />
            </section>
          )}
          <section>
            <SectionTitle>Price log</SectionTitle>
            <PriceLogList rows={detail.data.priceLog} limit={10} />
          </section>
        </div>
      )}
    </Modal>
  );
}
