import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  api,
  type EditInvoiceLinePayload,
  type InvoiceLineDto,
  type InvoiceLineServiceOptionsDto,
  type InvoicePriceLineDto,
  type RateTermsDto,
} from '@/lib/api';
import { PriceTab } from '../components/invoice-panel/PriceTab';

/*
 * The Price tab's rate terms (free km, price per km, free minutes, price per
 * minute), the working printed under Distance and Waiting, and the Add service
 * picker. Rendered on its own: the panel around it is covered elsewhere.
 */

beforeAll(() => {
  // Radix's popper measures its trigger; jsdom has no ResizeObserver.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function row(p: Partial<InvoicePriceLineDto> & Pick<InvoicePriceLineDto, 'key' | 'kind' | 'label' | 'amount'>): InvoicePriceLineDto {
  return {
    id: `pl-${p.key}`,
    detail: null,
    sortOrder: 0,
    editable: true,
    cardAmount: null,
    quotedAmount: null,
    source: null,
    reason: null,
    reasonBy: null,
    ...p,
  } as InvoicePriceLineDto;
}

const CARD_TERMS: RateTermsDto = { freeKm: 4, ratePerKm: 6, freeWaitMinutes: 7, waitRatePerMinute: 10 };

function lineOf(over: Partial<InvoiceLineDto> = {}): InvoiceLineDto {
  return {
    id: 'line-1',
    consignment: {
      id: 'c-1',
      orderNo: 'DRZ-20261201-0001',
      clientReference: null,
      status: 'DELIVERED',
      deliveredAt: null,
      pickedUpAt: null,
      date: '2026-12-01',
      sender: { name: 'A', line1: '1 St', city: 'Toronto', province: 'ON', postcode: null },
      receiver: { name: 'B', line1: '2 St', city: 'Toronto', province: 'ON', postcode: null },
      qty: 1,
      weightLb: 1,
      items: [],
      serviceLevel: null,
    },
    rateCardId: 'card-1',
    rateCard: { id: 'card-1', name: 'Daraz 2026', isGeneric: false },
    cardChanged: false,
    rateTerms: { card: CARD_TERMS, quote: null },
    levyPct: 0,
    taxPct: 13,
    cardOnly: true,
    pickedQuoteId: null,
    distanceKm: 12.4,
    waitMinutes: 43,
    pickupWaitMinutes: 25,
    deliveryWaitMinutes: 18,
    freeWaitMinutes: 7,
    chargedWaitMinutes: 36,
    baseAmount: 100,
    serviceAmount: 0,
    levyAmount: 0,
    taxAmount: 66.35,
    grandTotal: 576.75,
    ratingNotes: null,
    edited: false,
    priceSource: 'CARD',
    quote: null,
    quoteNote: null,
    cardLevyPct: null,
    quotedLevyPct: null,
    cardGrandTotal: null,
    quotedGrandTotal: null,
    priceLines: [
      row({ key: 'base', kind: 'BASE', label: 'Base', amount: 100, sortOrder: 1 }),
      row({ key: 'distance', kind: 'DISTANCE', label: 'Distance', amount: 50.4, sortOrder: 2, detail: 'server working' }),
      row({ key: 'waiting', kind: 'WAITING', label: 'Waiting', amount: 360, sortOrder: 3 }),
      row({ key: 'tax', kind: 'TAX', label: 'Tax', amount: 66.35, sortOrder: 9, editable: false }),
    ],
    ...over,
  } as InvoiceLineDto;
}

/** A job priced from its quote: Distance charged from the quote, Waiting from the card. */
function quotedLine(): InvoiceLineDto {
  return lineOf({
    priceSource: 'QUOTE',
    cardOnly: false,
    quote: { id: 'q-1', ref: 'Q-000123', version: 2, createdAt: '2026-12-01T10:00:00Z', createdBy: 'Sara Khan' },
    rateTerms: {
      card: { freeKm: 5, ratePerKm: 5, freeWaitMinutes: 7, waitRatePerMinute: 10 },
      quote: { freeKm: 4, ratePerKm: 6, freeWaitMinutes: 10, waitRatePerMinute: 8 },
    },
    priceLines: [
      row({ key: 'base', kind: 'BASE', label: 'Base', amount: 100, cardAmount: 100, quotedAmount: 100, source: 'QUOTE', sortOrder: 1 }),
      row({ key: 'distance', kind: 'DISTANCE', label: 'Distance', amount: 50.4, cardAmount: 37, quotedAmount: 50.4, source: 'QUOTE', sortOrder: 2 }),
      row({ key: 'waiting', kind: 'WAITING', label: 'Waiting', amount: 360, cardAmount: 360, quotedAmount: 264, source: 'CARD', sortOrder: 3 }),
      row({ key: 'tax', kind: 'TAX', label: 'Tax', amount: 66.35, sortOrder: 9, editable: false }),
    ],
  });
}

function renderTab(line: InvoiceLineDto, opts: { editable?: boolean } = {}) {
  const onSave = vi.fn<(body: EditInvoiceLinePayload) => void>();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <PriceTab
        invoiceId="inv-1"
        line={line}
        editable={opts.editable ?? true}
        busy={false}
        isAdmin
        onSave={onSave}
        onSwitchSource={vi.fn()}
      />
    </QueryClientProvider>,
  );
  return { onSave };
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByRole('textbox', { name: label }), { target: { value } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

describe('PriceTab — rate terms', () => {
  it('spells out the distance and waiting sums from the card terms', () => {
    renderTab(lineOf());
    expect(
      screen.getByText('First 4 km free · 12.4 km − 4 km = 8.4 km × $6.00/km = $50.40'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Pickup 25 min + delivery 18 min = 43 min · first 7 min free · 36 min × $10.00/min = $360.00',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Free km (rate card)' })).toHaveValue('4');
    expect(screen.getByRole('textbox', { name: 'Price per km (rate card)' })).toHaveValue('6.00');
    expect(screen.getByRole('textbox', { name: 'Free waiting (min) (rate card)' })).toHaveValue('7');
    expect(screen.getByRole('textbox', { name: 'Waiting price per min (rate card)' })).toHaveValue('10.00');
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });

  it('says when distance or waiting was never measured', () => {
    renderTab(lineOf({ distanceKm: null, waitMinutes: null, pickupWaitMinutes: null, deliveryWaitMinutes: null }));
    expect(screen.getByText('Distance not measured')).toBeInTheDocument();
    expect(screen.getByText('Waiting not recorded')).toBeInTheDocument();
  });

  it('reads the terms as text once the invoice is closed, with no picker', () => {
    renderTab(lineOf(), { editable: false });
    expect(screen.getByText('4 km')).toBeInTheDocument();
    expect(screen.getByText('$6.00/km')).toBeInTheDocument();
    expect(screen.getByText('7 min')).toBeInTheDocument();
    expect(screen.getByText('$10.00/min')).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Free km (rate card)' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Add service/ })).toBeNull();
  });

  it('previews a typed term on an unquoted job and saves all four, without a clashing amount', () => {
    const { onSave } = renderTab(lineOf());
    type('Base', '110.00');
    type('Free km (rate card)', '5');

    // 12.4 − 5 = 7.4 km × $6 = $44.40, worked out rather than typed.
    expect(screen.getByTestId('terms-amount-distance')).toHaveTextContent('44.40');
    expect(screen.queryByRole('textbox', { name: 'Distance' })).toBeNull();
    expect(
      screen.getByText('First 5 km free · 12.4 km − 5 km = 7.4 km × $6.00/km = $44.40'),
    ).toBeInTheDocument();
    // 110 + 44.40 + 360 = 514.40; tax 13% = 66.87; total 581.27.
    expect(screen.getByText('$581.27')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('2 unsaved changes');

    save();
    expect(onSave).toHaveBeenCalledTimes(1);
    const body = onSave.mock.calls[0][0];
    expect(body).toEqual({
      baseAmount: 110,
      rateTerms: { card: { freeKm: 5, ratePerKm: 6, freeWaitMinutes: 7, waitRatePerMinute: 10 } },
    });
    expect(body).not.toHaveProperty('distanceAmount');
    expect(body).not.toHaveProperty('waitingAmount');
  });

  it('refuses to save a side missing a term until it is filled in', () => {
    const { onSave } = renderTab(
      lineOf({ rateTerms: { card: { ...CARD_TERMS, ratePerKm: null }, quote: null } }),
    );
    type('Free km (rate card)', '3');

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Rate card terms are saved as a set of four: fill in Price per km.',
    );
    expect(screen.getByRole('textbox', { name: 'Price per km (rate card)' })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();

    type('Price per km (rate card)', '2.5');
    expect(screen.queryByRole('alert')).toBeNull();
    save();
    expect(onSave.mock.calls[0][0]).toEqual({
      rateTerms: { card: { freeKm: 3, ratePerKm: 2.5, freeWaitMinutes: 7, waitRatePerMinute: 10 } },
    });
  });

  it('flags a term outside its bounds', () => {
    renderTab(lineOf());
    type('Free waiting (min) (rate card)', '7.5');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Rate card: Free waiting (min) must be a whole number from 0 to 1,440.',
    );
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  });

  it('on a quoted job, the charged amount follows only the side the row is charged from', () => {
    const { onSave } = renderTab(quotedLine());

    // Card terms move; Distance is charged from the quote, so it stays put.
    type('Free km (rate card)', '6');
    expect(screen.getByTestId('terms-amount-distance')).toHaveTextContent('50.40');
    expect(
      screen.getByText('Rate card after save: First 6 km free · 12.4 km − 6 km = 6.4 km × $5.00/km = $32.00'),
    ).toBeInTheDocument();
    // Waiting is charged from the card, so it follows the card's (unchanged) waiting terms.
    expect(screen.getByTestId('terms-amount-waiting')).toHaveTextContent('360.00');

    // Quoted price per km moves: Distance follows it.
    type('Price per km (quoted)', '7');
    expect(screen.getByTestId('terms-amount-distance')).toHaveTextContent('58.80');

    save();
    expect(onSave.mock.calls[0][0]).toEqual({
      rateTerms: {
        card: { freeKm: 6, ratePerKm: 5, freeWaitMinutes: 7, waitRatePerMinute: 10 },
        quote: { freeKm: 4, ratePerKm: 7, freeWaitMinutes: 10, waitRatePerMinute: 8 },
      },
    });
  });

  it('never offers Distance or Waiting a typed amount, and saves Base without them', () => {
    for (const line of [lineOf(), quotedLine()]) {
      const { onSave } = renderTab(line);
      expect(screen.queryByRole('textbox', { name: 'Distance' })).toBeNull();
      expect(screen.queryByRole('textbox', { name: 'Waiting' })).toBeNull();
      expect(screen.getByRole('textbox', { name: 'Base' })).toHaveValue('100.00');
      expect(screen.getByTestId('terms-amount-distance')).toHaveTextContent('50.40');
      expect(screen.getByTestId('terms-amount-waiting')).toHaveTextContent('360.00');

      type('Base', '110.00');
      save();
      expect(onSave.mock.calls[0][0]).toEqual({ baseAmount: 110 });
      cleanup();
    }
  });

  it('a new price per km moves the Distance amount, and Save sends the terms but no amount', () => {
    const { onSave } = renderTab(lineOf());
    type('Price per km (rate card)', '7');

    // (12.4 − 4) km × $7 = $58.80, worked out live from the typed term.
    expect(screen.getByTestId('terms-amount-distance')).toHaveTextContent('58.80');
    expect(screen.queryByRole('textbox', { name: 'Distance' })).toBeNull();

    save();
    const body = onSave.mock.calls[0][0];
    expect(body).toEqual({
      rateTerms: { card: { freeKm: 4, ratePerKm: 7, freeWaitMinutes: 7, waitRatePerMinute: 10 } },
    });
    expect(body).not.toHaveProperty('distanceAmount');
    expect(body).not.toHaveProperty('waitingAmount');
  });

  it('keeps an unmeasured row at its saved amount, with nothing to type and no amount sent', () => {
    const { onSave } = renderTab(lineOf({ distanceKm: null }));
    type('Free km (rate card)', '5');
    // No distance to work from: the server keeps the row's amount, so no $0.00 preview.
    expect(screen.getByTestId('terms-amount-distance')).toHaveTextContent('50.40');
    expect(screen.queryByRole('textbox', { name: 'Distance' })).toBeNull();
    save();
    const body = onSave.mock.calls[0][0];
    expect(body).not.toHaveProperty('distanceAmount');
    expect(body).not.toHaveProperty('waitingAmount');
    expect(body.rateTerms).toEqual({
      card: { freeKm: 5, ratePerKm: 6, freeWaitMinutes: 7, waitRatePerMinute: 10 },
    });
  });

  it('Discard puts the terms back', () => {
    renderTab(lineOf());
    type('Free km (rate card)', '9');
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.getByRole('textbox', { name: 'Free km (rate card)' })).toHaveValue('4');
    expect(screen.getByTestId('terms-amount-distance')).toHaveTextContent('50.40');
  });
});

describe('PriceTab — Add service', () => {
  const OPTIONS: InvoiceLineServiceOptionsDto = {
    rateCard: { id: 'gen', name: 'Generic', isGeneric: true },
    services: [
      { id: 's1', name: 'Tailgate', rate: 25, source: 'GENERIC', onJob: true },
      { id: 's2', name: 'Inside delivery', rate: 40, source: 'CARD', onJob: false },
      { id: 's3', name: 'Liftgate', rate: 30, source: 'STANDARD', onJob: false },
    ],
  };

  /** A service's row in the open picker — the label wrapping its tick-box. */
  const rowOf = (name: string) => screen.getByText(name, { selector: 'span' }).closest('label') as HTMLElement;
  const boxOf = (name: string) => within(rowOf(name)).getByRole('checkbox');
  const open = async () => {
    fireEvent.click(screen.getByRole('button', { name: /Add service/ }));
    await screen.findByText('Their rate card · Generic');
  };

  it('loads only when opened, and lists the services the way the consignment picker does', async () => {
    const list = vi.spyOn(api, 'listInvoiceLineServiceOptions').mockResolvedValue(OPTIONS);
    renderTab(lineOf());
    expect(list).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Add price line/ })).toBeInTheDocument();

    await open();
    expect(list).toHaveBeenCalledWith('inv-1', 'line-1');
    expect(screen.getByPlaceholderText('Search services')).toBeInTheDocument();
    expect(screen.getByText('Standard list · billed at the standard price')).toBeInTheDocument();

    expect(within(rowOf('Tailgate')).getByText('Generic')).toBeInTheDocument();
    expect(within(rowOf('Liftgate')).getByText('Standard')).toBeInTheDocument();
    expect(within(rowOf('Inside delivery')).getByText('Card')).toBeInTheDocument();
    expect(within(rowOf('Inside delivery')).getByText('$40.00')).toBeInTheDocument();
    expect(screen.getByText('0 selected')).toBeInTheDocument();
  });

  it('ticking adds an editable line at the service price, and unticking takes it back', async () => {
    vi.spyOn(api, 'listInvoiceLineServiceOptions').mockResolvedValue(OPTIONS);
    const { onSave } = renderTab(lineOf());
    await open();

    fireEvent.click(boxOf('Inside delivery'));
    expect(boxOf('Inside delivery')).toBeChecked();
    expect(screen.getByDisplayValue('Inside delivery')).toBeInTheDocument();
    expect(screen.getByDisplayValue('40.00')).toBeInTheDocument();
    expect(screen.getByText('1 selected')).toBeInTheDocument();

    fireEvent.click(boxOf('Inside delivery'));
    expect(boxOf('Inside delivery')).not.toBeChecked();
    expect(screen.queryByDisplayValue('Inside delivery')).toBeNull();
    expect(screen.getByText('0 selected')).toBeInTheDocument();

    fireEvent.click(boxOf('Liftgate'));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByText('Their rate card · Generic')).toBeNull();
    expect(screen.getByRole('button', { name: /Add service · 1 added/ })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Amount' })).toHaveValue('30.00');

    save();
    expect(onSave.mock.calls[0][0]).toEqual({
      serviceAmounts: [],
      manualLines: [{ label: 'Liftgate', amount: 30 }],
    });
  });

  it('shows a service already on the job ticked, locked and marked', async () => {
    vi.spyOn(api, 'listInvoiceLineServiceOptions').mockResolvedValue(OPTIONS);
    renderTab(lineOf());
    await open();

    const tailgate = boxOf('Tailgate');
    expect(tailgate).toBeChecked();
    expect(tailgate).toBeDisabled();
    expect(within(rowOf('Tailgate')).getByText('on this job')).toBeInTheDocument();
    fireEvent.click(tailgate);
    expect(screen.queryByDisplayValue('Tailgate')).toBeNull();
    expect(screen.getByText('0 selected')).toBeInTheDocument();
  });

  it('at the cap, says so and locks the unticked rows, but a tick can still be taken back', async () => {
    vi.spyOn(api, 'listInvoiceLineServiceOptions').mockResolvedValue(OPTIONS);
    const manual = Array.from({ length: 19 }, (_, i) =>
      row({ key: `m${i}`, kind: 'MANUAL', label: `Extra ${i}`, amount: 1, sortOrder: 20 + i }),
    );
    const line = lineOf();
    renderTab({ ...line, priceLines: [...line.priceLines, ...manual] });
    await open();

    fireEvent.click(boxOf('Inside delivery'));
    expect(screen.getByText('A job can carry at most 20 added lines.')).toBeInTheDocument();
    expect(boxOf('Liftgate')).toBeDisabled();
    expect(boxOf('Inside delivery')).toBeEnabled();

    fireEvent.click(boxOf('Inside delivery'));
    expect(screen.queryByText('A job can carry at most 20 added lines.')).toBeNull();
    expect(boxOf('Liftgate')).toBeEnabled();
  });

  it('stops adding lines at the 20-line cap', () => {
    const manual = Array.from({ length: 20 }, (_, i) =>
      row({ key: `m${i}`, kind: 'MANUAL', label: `Extra ${i}`, amount: 1, sortOrder: 20 + i }),
    );
    const line = lineOf();
    renderTab({ ...line, priceLines: [...line.priceLines, ...manual] });
    expect(screen.getByRole('button', { name: /Add price line/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Add service/ })).toBeDisabled();
  });
});
