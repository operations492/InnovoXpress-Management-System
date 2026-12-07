import type { InvoiceDetailDto } from '@/lib/api';

/*
 * The quoted prices on an invoice that differ from the rate card, with the
 * reason someone typed when they quoted them. Pure: no React, no fetching.
 *
 * Only rows still charged from the quote count. A row typed over by hand
 * (`source: null`) or switched back to the card keeps its old reason on the
 * wire so "Use quoted price" can restore it — but it is not a price change any
 * more, so it is not listed. This is the same rule the server counts with
 * for `priceChangeCount` and the banner.
 */

export interface PriceChange {
  orderNo: string;
  label: string;
  /** The row's rate-card price; null when the card had none. */
  card: number | null;
  /** What the invoice charges for it. */
  charged: number;
  reason: string;
  reasonBy: string | null;
}

export function priceChangesOf(inv: Pick<InvoiceDetailDto, 'lines'>): PriceChange[] {
  return inv.lines.flatMap((line) =>
    line.priceLines.flatMap((p) =>
      p.source === 'QUOTE' && p.reason !== null
        ? [
            {
              orderNo: line.consignment.orderNo,
              label: p.label,
              card: p.cardAmount,
              charged: p.amount,
              reason: p.reason,
              reasonBy: p.reasonBy,
            },
          ]
        : [],
    ),
  );
}

/*
 * What Reprice says it did. The server re-prices a job with a current saved
 * quote from that quote, not the card, so the note follows the source the
 * re-priced line came back with rather than assuming the card.
 */
export function repricedNote(inv: Pick<InvoiceDetailDto, 'lines'>, lineId: string): string {
  const line = inv.lines.find((l) => l.id === lineId);
  return line?.priceSource === 'QUOTE' ? 'Re-priced from the quote' : 'Re-priced from the rate card';
}
