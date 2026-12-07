import { describe, expect, it } from 'vitest';
import type { InvoiceLineDto, InvoicePriceLineDto } from '@/lib/api';
import { priceChangesOf, repricedNote } from '../priceChanges';

/** One price row; every field the function reads, the rest left at defaults. */
function row(
  over: Partial<InvoicePriceLineDto> & Pick<InvoicePriceLineDto, 'key' | 'kind'>,
): InvoicePriceLineDto {
  return {
    id: `p-${over.key}`,
    label: over.key,
    detail: null,
    amount: 0,
    sortOrder: 0,
    editable: true,
    cardAmount: null,
    quotedAmount: null,
    source: null,
    reason: null,
    reasonBy: null,
    ...over,
  };
}

/** A job with only what `priceChangesOf` reads filled in. */
function job(orderNo: string, priceLines: InvoicePriceLineDto[]): InvoiceLineDto {
  return {
    id: `line-${orderNo}`,
    consignment: { orderNo },
    priceSource: 'QUOTE',
    priceLines,
  } as unknown as InvoiceLineDto;
}

describe('priceChangesOf', () => {
  it('lists every row still charged from the quote that carries a reason', () => {
    const inv = {
      lines: [
        job('DRZ-20261201-0001', [
          row({ key: 'base', kind: 'BASE', label: 'Base', amount: 80, cardAmount: 95, quotedAmount: 80, source: 'QUOTE', reason: 'Regular customer', reasonBy: 'Sara Khan' }),
          row({ key: 'distance', kind: 'DISTANCE', label: 'Distance', amount: 12, cardAmount: 12, quotedAmount: 12, source: 'QUOTE' }),
        ]),
        job('DRZ-20261201-0002', [
          row({ key: 'levy', kind: 'LEVY', label: 'Levy', amount: 4, cardAmount: null, quotedAmount: 4, source: 'QUOTE', reason: 'Fuel', reasonBy: null }),
        ]),
      ],
    };

    expect(priceChangesOf(inv)).toEqual([
      { orderNo: 'DRZ-20261201-0001', label: 'Base', card: 95, charged: 80, reason: 'Regular customer', reasonBy: 'Sara Khan' },
      { orderNo: 'DRZ-20261201-0002', label: 'Levy', card: null, charged: 4, reason: 'Fuel', reasonBy: null },
    ]);
  });

  it('leaves out rows switched to the card or typed over by hand, even with a reason kept', () => {
    const inv = {
      lines: [
        job('TCS-20261201-0001', [
          row({ key: 'base', kind: 'BASE', amount: 95, cardAmount: 95, quotedAmount: 80, source: 'CARD', reason: 'Regular customer', reasonBy: 'Sara' }),
          row({ key: 'distance', kind: 'DISTANCE', amount: 20, cardAmount: 12, quotedAmount: 10, source: null, reason: 'Short hop', reasonBy: 'Sara' }),
        ]),
      ],
    };
    expect(priceChangesOf(inv)).toEqual([]);
  });

  it('is empty for an invoice with no quoted jobs', () => {
    const inv = {
      lines: [job('APX-20261201-0001', [row({ key: 'base', kind: 'BASE', amount: 50 })])],
    };
    expect(priceChangesOf(inv)).toEqual([]);
    expect(priceChangesOf({ lines: [] })).toEqual([]);
  });
});

describe('repricedNote', () => {
  it('says the quote when the re-priced line came back priced from its quote', () => {
    const inv = { lines: [job('DRZ-20261201-0001', [])] };
    expect(repricedNote(inv, 'line-DRZ-20261201-0001')).toBe('Re-priced from the quote');
  });

  it('says the rate card for a card-priced line', () => {
    const card = { ...job('TCS-20261201-0001', []), priceSource: 'CARD' } as InvoiceLineDto;
    expect(repricedNote({ lines: [card] }, 'line-TCS-20261201-0001')).toBe(
      'Re-priced from the rate card',
    );
  });
});
