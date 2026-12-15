/*
 * A saved quote, read-only — any version, current or old. Same layout as the
 * editor so an operator comparing the two is never re-reading a new format;
 * reasons come from the stored changes, with their price impact (incl. tax).
 */
import type { ReactNode } from 'react';
import { Badge, Card, DataTable, type ColumnDef } from '@/ui';
import type { QuoteChangeDto, QuoteServiceDto, StoredQuoteDto } from '@/lib/api';
import { AFTER_HOURS_KEY, VALUE_FIELDS, VALUE_LABELS, serviceKey, type ValueField } from '../quoteDraft';
import { formatKm, formatValue, money, signedMoney, when, who } from '../format';
import { CardPrice, MatchLine, QuoteTotals, WaitingTerms, Warnings } from './QuoteEditor';

function Reason({ change }: { change: QuoteChangeDto | undefined }) {
  if (!change) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 text-sm">
      {change.automatic && <Badge tone="neutral">Automatic</Badge>}
      <span className={change.automatic ? 'text-muted-foreground' : undefined}>{change.reason}</span>
      {change.impact !== null && (
        <span className="text-xs tabular-nums text-muted-foreground">({signedMoney(change.impact)})</span>
      )}
    </span>
  );
}

export interface SavedQuoteViewProps {
  quote: StoredQuoteDto;
  heading?: ReactNode;
}

export function SavedQuoteView({ quote: q, heading }: SavedQuoteViewProps) {
  const changeOf = (field: string) => q.changes.find((c) => c.field === field);
  const ahChange = changeOf(AFTER_HOURS_KEY);

  const valueColumns: ColumnDef<{ f: ValueField }>[] = [
    { key: 'value', header: 'Value', width: 170, render: ({ f }) => VALUE_LABELS[f] },
    {
      key: 'card',
      header: 'Rate card',
      width: 120,
      render: ({ f }) => {
        const card = q.values[f].card;
        return <span className="tabular-nums">{card === null ? '—' : formatValue(f, card)}</span>;
      },
    },
    {
      key: 'quote',
      header: 'Quote',
      width: 120,
      render: ({ f }) => (
        <span className={`tabular-nums ${q.values[f].changed ? 'font-semibold' : ''}`}>
          {formatValue(f, q.values[f].final)}
        </span>
      ),
    },
    { key: 'reason', header: 'Reason', render: ({ f }) => <Reason change={changeOf(f)} /> },
  ];

  const serviceColumns: ColumnDef<QuoteServiceDto>[] = [
    { key: 'service', header: 'Service', width: 170, render: (s) => s.name },
    { key: 'card', header: 'Rate card', width: 120, render: (s) => <CardPrice s={s} /> },
    {
      key: 'quote',
      header: 'Quote',
      width: 120,
      render: (s) => (
        <span className={`tabular-nums ${s.changed ? 'font-semibold' : ''}`}>{money(s.price)}</span>
      ),
    },
    {
      key: 'reason',
      header: 'Reason',
      render: (s) => (s.additionalServiceId ? <Reason change={changeOf(serviceKey(s.additionalServiceId))} /> : null),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      {heading}

      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">
            Quote {q.ref} v{q.version}
          </span>
          <Badge tone={q.isCurrent ? 'accent' : 'neutral'}>{q.isCurrent ? 'Current' : 'Old version'}</Badge>
        </div>
        <span className="text-xs text-muted-foreground">
          Saved {when(q.createdAt)} by {who(q.createdBy)}
        </span>
      </div>

      <MatchLine match={q.match} editable={false} />

      <div className="flex flex-col gap-1 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">Distance</span>
          <span className="tabular-nums">{formatKm(q.distance.km)}</span>
          <Badge tone="neutral">{q.distance.source === 'GOOGLE' ? 'Google' : 'Typed'}</Badge>
        </div>
        {q.distance.note && <span className="text-xs text-muted-foreground">{q.distance.note}</span>}
      </div>

      <Card padding={0}>
        <DataTable columns={valueColumns} rows={VALUE_FIELDS.map((f) => ({ f }))} rowKey={(r) => r.f} />
      </Card>

      {q.services.length > 0 && (
        <Card title="Additional services" padding={0}>
          <DataTable
            columns={serviceColumns}
            rows={q.services}
            rowKey={(s, i) => s.additionalServiceId ?? `service-${i}`}
          />
        </Card>
      )}

      <div className="flex flex-col gap-1 rounded-md border p-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">After Hour Charge</span>
          <Badge tone={q.afterHours.included ? 'accent' : 'neutral'}>
            {q.afterHours.included ? 'Included' : 'Not included'}
          </Badge>
        </div>
        {q.afterHours.note && <span className="text-xs text-muted-foreground">{q.afterHours.note}</span>}
        {ahChange && <Reason change={ahChange} />}
      </div>

      <QuoteTotals card={q.card} final={q.final} discountReason={changeOf('discountPct')?.reason} />

      <WaitingTerms text={q.waitingTerms.text} />

      <Warnings items={q.warnings} />
    </div>
  );
}
