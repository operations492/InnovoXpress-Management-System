import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { api, type InvoiceLineDto, type InvoicePriceLineDto, type PriceLogDto } from '@/lib/api';
import { InvoicePricePanel, type InvoicePricePanelProps } from '../components/InvoicePricePanel';

/*
 * A quoted job in the invoice's price pane: the three price columns, the
 * reasons, and the admin-only switch between the rate card and the quote.
 *
 * The role comes from the auth context, so the context is stood in for here
 * and flipped per test.
 */

const auth = vi.hoisted(() => ({ role: 'admin' as 'admin' | 'operator' }));

vi.mock('@/state/AuthProvider', () => ({
  useAuth: () => ({
    user: {
      id: 'u1',
      email: 'someone@innovoxpress.com',
      name: 'Someone',
      role: auth.role,
      active: true,
      driver: null,
    },
    signOut: vi.fn(),
  }),
}));

function row(
  over: Partial<InvoicePriceLineDto> & Pick<InvoicePriceLineDto, 'key' | 'kind' | 'label'>,
): InvoicePriceLineDto {
  return {
    id: `p-${over.key}`,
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

const QUOTED_ROWS: InvoicePriceLineDto[] = [
  row({ key: 'base', kind: 'BASE', label: 'Base', amount: 80, cardAmount: 95, quotedAmount: 80, source: 'QUOTE', reason: 'Regular customer', reasonBy: 'Sara Khan' }),
  row({ key: 'distance', kind: 'DISTANCE', label: 'Distance', detail: '25 km, 20 free x 2.50', amount: 12.5, cardAmount: 10, quotedAmount: 12.5, source: 'QUOTE' }),
  row({ key: 'svc-ah', kind: 'SERVICE', label: 'After Hour', detail: 'quoted price', editable: false, amount: 30, cardAmount: 25, quotedAmount: 30, source: 'QUOTE' }),
  row({ key: 'svc-tail', kind: 'SERVICE', label: 'Tailgate', detail: 'edited by hand', amount: 40, cardAmount: 35, quotedAmount: 30, source: null, reason: 'Kept from the quote', reasonBy: 'Sara Khan' }),
  row({ key: 'levy', kind: 'LEVY', label: 'Levy 5%', editable: false, amount: 8.13, cardAmount: null, quotedAmount: 8.13, source: 'QUOTE' }),
  row({ key: 'tax', kind: 'TAX', label: 'HST 13%', editable: false, amount: 22.18, cardAmount: 21.5, quotedAmount: 20.84, source: null }),
];

function line(over: Partial<InvoiceLineDto> = {}): InvoiceLineDto {
  return {
    id: 'line-1',
    consignment: {
      id: 'c1',
      orderNo: 'DRZ-20261201-0001',
      clientReference: null,
      status: 'DELIVERED',
      deliveredAt: '2026-12-01T15:00:00.000Z',
      pickedUpAt: '2026-12-01T13:00:00.000Z',
      date: '2026-12-01T00:00:00.000Z',
      sender: { name: 'Daraz', line1: '1 King St', city: 'Toronto', province: 'ON', postcode: 'M5H 1A1' },
      receiver: { name: 'Ali', line1: '2 Queen St', city: 'Mississauga', province: 'ON', postcode: 'L5B 1A1' },
      qty: 1,
      weightLb: 10,
      items: [],
    },
    rateCardId: 'card-1',
    levyPct: 5,
    distanceKm: 25,
    waitMinutes: null,
    pickupWaitMinutes: null,
    deliveryWaitMinutes: null,
    freeWaitMinutes: null,
    chargedWaitMinutes: null,
    baseAmount: 80,
    serviceAmount: 70,
    levyAmount: 8.13,
    taxAmount: 22.18,
    grandTotal: 192.81,
    ratingNotes: null,
    edited: false,
    priceSource: 'QUOTE',
    quote: { id: 'q1', ref: 'Q-000123', version: 2, createdAt: '2026-11-30T12:00:00.000Z', createdBy: 'Sara Khan' },
    quoteNote: null,
    cardLevyPct: 5,
    quotedLevyPct: 5,
    cardGrandTotal: 189.5,
    quotedGrandTotal: 181.47,
    priceLines: QUOTED_ROWS,
    ...over,
  };
}

const UNQUOTED = line({
  priceSource: 'CARD',
  quote: null,
  cardLevyPct: null,
  quotedLevyPct: null,
  cardGrandTotal: null,
  quotedGrandTotal: null,
  priceLines: [
    row({ key: 'base', kind: 'BASE', label: 'Base', amount: 95 }),
    row({ key: 'svc-ah', kind: 'SERVICE', label: 'After Hour', detail: 'after hours', editable: false, amount: 25 }),
  ],
});

function renderPanel(props: Partial<InvoicePricePanelProps> = {}) {
  const onSwitchSource = vi.fn();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={qc}>
      <InvoicePricePanel
        invoiceId="inv-1"
        line={line()}
        editable
        busy={false}
        canRemove
        onSave={vi.fn()}
        onReprice={vi.fn()}
        onRemove={vi.fn()}
        onSwitchSource={onSwitchSource}
        {...props}
      />
    </QueryClientProvider>,
  );
  const rowOf = (key: string) => {
    const el = view.container.querySelector<HTMLElement>(`[data-price-key="${key}"]`);
    if (!el) throw new Error(`no price row ${key}`);
    return el;
  };
  return { onSwitchSource, rowOf, ...view };
}

beforeEach(() => {
  auth.role = 'admin';
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('InvoicePricePanel — a job priced from a quote', () => {
  it('shows rate card, quoted and charged side by side, with the quote and its reasons', () => {
    const { rowOf } = renderPanel();

    expect(screen.getByText('Rate card')).toBeInTheDocument();
    expect(screen.getByText('Quoted')).toBeInTheDocument();
    expect(screen.getByText('Charged')).toBeInTheDocument();
    expect(screen.getByText('Priced from quote Q-000123 v2 · Sara Khan')).toBeInTheDocument();

    const base = rowOf('base');
    expect(within(base).getByText('$95.00')).toBeInTheDocument();
    expect(within(base).getAllByText('$80.00')).toHaveLength(2);
    expect(within(base).getByText('quote')).toBeInTheDocument();
    expect(within(base).getByText('Regular customer — Sara Khan')).toBeInTheDocument();

    // A missing card price reads as a dash, not $0.00.
    expect(within(rowOf('levy')).getByText('—')).toBeInTheDocument();
    // The hand-edited row keeps its reason on the wire, but it no longer explains the charge.
    expect(within(rowOf('svc-tail')).getByText('by hand')).toBeInTheDocument();
    expect(screen.queryByText(/Kept from the quote/)).not.toBeInTheDocument();
  });

  it('Use card price charges that row from the rate card', () => {
    const { rowOf, onSwitchSource } = renderPanel();
    const distance = rowOf('distance');

    expect(within(distance).queryByRole('button', { name: 'Use quoted price' })).toBeNull();
    fireEvent.click(within(distance).getByRole('button', { name: 'Use card price' }));
    expect(onSwitchSource).toHaveBeenCalledWith('distance', 'CARD');
  });

  it('cannot use a card price that does not exist', () => {
    const { rowOf } = renderPanel();
    const levy = rowOf('levy');

    expect(within(levy).getByRole('button', { name: 'Use card price' })).toBeDisabled();
    expect(within(levy).getByText('No rate card price')).toBeInTheDocument();
  });

  it('offers the switch on the levy and After Hour rows although they cannot be typed over', () => {
    const { rowOf } = renderPanel();

    expect(within(rowOf('levy')).getByRole('button', { name: 'Use card price' })).toBeInTheDocument();
    const ah = rowOf('svc-ah');
    expect(within(ah).getByRole('button', { name: 'Use card price' })).toBeEnabled();
    // Tax is worked out from the rows above: never switched.
    expect(within(rowOf('tax')).queryByRole('button')).toBeNull();
  });

  it('a row typed over by hand offers both prices back', () => {
    const { rowOf, onSwitchSource } = renderPanel();
    const tail = rowOf('svc-tail');

    fireEvent.click(within(tail).getByRole('button', { name: 'Use quoted price' }));
    expect(onSwitchSource).toHaveBeenCalledWith('svc-tail', 'QUOTE');
    expect(within(tail).getByRole('button', { name: 'Use card price' })).toBeEnabled();
  });

  it('says where the After Hour charge came from instead of "added by the system"', () => {
    renderPanel();
    expect(screen.getByText('quoted price')).toBeInTheDocument();
    expect(screen.queryByText('added by the system')).not.toBeInTheDocument();
  });

  it('shows the quote but offers no switch to an operator', () => {
    auth.role = 'operator';
    renderPanel();

    expect(screen.getByText('Rate card')).toBeInTheDocument();
    expect(screen.getByText('Regular customer — Sara Khan')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use card price' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Use quoted price' })).toBeNull();
  });

  it('offers no switch once the invoice is approved', () => {
    renderPanel({ editable: false });
    expect(screen.queryByRole('button', { name: 'Use card price' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Use quoted price' })).toBeNull();
  });

  it('a quote that did not match the order is called out', () => {
    renderPanel({
      line: {
        ...UNQUOTED,
        quote: { id: 'q9', ref: 'Q-000124', version: 1, createdAt: '2026-11-30T12:00:00.000Z', createdBy: 'Sara Khan' },
        quoteNote: 'Quote Q-000124 v1 is for TCS · Expedite, order is Daraz · Expedite — priced from rate card.',
      },
    });
    expect(
      screen.getByText('Quote Q-000124 v1 is for TCS · Expedite, order is Daraz · Expedite — priced from rate card.'),
    ).toBeInTheDocument();
    // Still a card-priced job: the plain table.
    expect(screen.queryByText('Rate card')).toBeNull();
  });

  it('loads the price history only when asked', async () => {
    const log: PriceLogDto[] = [
      {
        id: 'log-1',
        at: '2026-12-02T15:00:00.000Z',
        event: 'LINE_SOURCE_SWITCHED',
        actor: { id: 'u1', name: 'Admin', email: 'admin@innovoxpress.com' },
        quoteId: 'q1',
        quoteRef: 'Q-000123',
        quoteVersion: 2,
        consignmentId: 'c1',
        orderNo: 'DRZ-20261201-0001',
        invoiceId: 'inv-1',
        invoiceNumber: 'INV-0001',
        invoiceLineId: 'line-1',
        clientName: 'Daraz',
        field: 'distance',
        label: 'Distance',
        from: 'Quoted $12.50',
        to: 'Rate card $10.00',
        reason: null,
        amount: 190.1,
        message: 'INV-0001 · DRZ-20261201-0001 · Distance: Quoted $12.50 → Rate card $10.00',
      },
    ];
    const spy = vi.spyOn(api, 'invoiceLinePriceLog').mockResolvedValue(log);
    renderPanel();

    expect(spy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Show price history' }));
    expect(
      await screen.findByText('INV-0001 · DRZ-20261201-0001 · Distance: Quoted $12.50 → Rate card $10.00'),
    ).toBeInTheDocument();
    expect(spy).toHaveBeenCalledWith('inv-1', 'line-1');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Hide price history' })).toBeInTheDocument());
  });
});

describe('InvoicePricePanel — a job priced from the rate card', () => {
  it('renders as before: no quote columns, no switches, no price history', () => {
    renderPanel({ line: UNQUOTED });

    expect(screen.getByText('Price type')).toBeInTheDocument();
    expect(screen.queryByText('Rate card')).toBeNull();
    expect(screen.queryByText('Quoted')).toBeNull();
    expect(screen.queryByText(/Priced from quote/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Use card price' })).toBeNull();
    expect(screen.queryByText('Price history')).toBeNull();
    expect(screen.getByText('added by the system')).toBeInTheDocument();
  });
});
