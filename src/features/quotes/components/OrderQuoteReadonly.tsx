/*
 * The order view's Quoted price tab: the saved quote, its versions and the
 * order's price log — all read-only. Working out a new price is Edit's job.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card } from '@/ui';
import { api, ApiError } from '@/lib/api';
import { QuoteNote } from './QuoteEditor';
import { SavedQuoteView } from './SavedQuoteView';
import { QuoteVersionsList } from './QuoteVersionsList';
import { PriceLogList } from './PriceLogList';

export interface OrderQuoteReadonlyProps {
  consignmentId: string;
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : 'Something went wrong';
}

export function OrderQuoteReadonly({ consignmentId }: OrderQuoteReadonlyProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const orderQuotes = useQuery({
    queryKey: ['consignment-quotes', consignmentId],
    queryFn: () => api.getOrderQuotes(consignmentId),
  });

  const current = orderQuotes.data?.current ?? null;
  // Picking the current version just shows it at the top; only an old one is fetched.
  const oldId = selectedId !== null && selectedId !== current?.id ? selectedId : null;
  const oldQuote = useQuery({
    queryKey: ['quote', oldId ?? ''],
    queryFn: () => api.getQuote(oldId!),
    enabled: oldId !== null,
  });

  if (orderQuotes.isPending) {
    return <p className="text-sm text-muted-foreground">Loading quote…</p>;
  }
  if (orderQuotes.isError) {
    const e = orderQuotes.error;
    if (e instanceof ApiError && e.status === 403) {
      return <p className="text-sm text-muted-foreground">Prices are not available to you.</p>;
    }
    return <p className="text-sm text-destructive">Couldn't load this order's quotes: {messageOf(e)}</p>;
  }

  const data = orderQuotes.data;
  if (!current) {
    return (
      <p className="text-sm text-muted-foreground">
        No saved quote for this order.{data.locked ? '' : ' Open Edit to work out one.'}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {data.changedSinceQuote.length > 0 && (
        <QuoteNote tone="warning">
          Order changed since quote: {data.changedSinceQuote.join(', ')}. Recalculate and save a new version.
        </QuoteNote>
      )}

      <SavedQuoteView quote={current} />

      {data.versions.length > 0 && (
        <Card title="Versions">
          <QuoteVersionsList
            versions={data.versions}
            selectedId={oldId ?? current.id}
            onSelect={(id) => setSelectedId(id === current.id ? null : id)}
          />
        </Card>
      )}

      {oldId !== null && (
        <div className="border-t pt-4">
          {oldQuote.isPending ? (
            <p className="text-sm text-muted-foreground">Loading quote…</p>
          ) : oldQuote.isError ? (
            <p className="text-sm text-destructive">Couldn't load this quote: {messageOf(oldQuote.error)}</p>
          ) : (
            <SavedQuoteView quote={oldQuote.data.quote} />
          )}
        </div>
      )}

      <Card title="Price log">
        <PriceLogList rows={data.priceLog} limit={20} />
      </Card>
    </div>
  );
}
