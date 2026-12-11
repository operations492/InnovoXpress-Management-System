import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { api, type InvoiceLineDto, type InvoicePriceLineDto, type PriceLogDto } from '@/lib/api';
import { InvoicePricePanel, type InvoicePricePanelProps } from '../components/InvoicePricePanel';

/*
 * One job in the invoice's right-hand pane: the heading with Reprice / Remove
 * and the quote picker, then three tabs — Price, Job details and (for a job a
 * quote is or was involved in) Price history.
 *
 * The Price tab is one table: rate card, quoted and charged side by side on a
 * quoted job, with the admin-only Card / Quote switch per row; every typed
 * change is a draft until the one save bar's "Save changes", and levy and tax
 * are only ever sent as rates.
 *
 * The role comes from the auth context, so the context is stood in for here
 * and flipped per test.
 */

const auth = vi.hoisted(() => ({ role: 'admin' as 'admin' | 'operator' }));

// The rate card window has its own tests; here it only has to open and close.
vi.mock('../components/rateCard/RateCardDialog', () => ({
  RateCardDialog: ({ cardId, onClose }: { cardId: string; onClose: () => void }) => (
    <div role="dialog" aria-label="Rate card window">
      {`Card ${cardId}`}
      <button type="button" onClick={onClose}>
        Close card
      </button>
    </div>
  ),
}));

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
  row({ key: 'svc-ah', kind: 'SERVICE', label: 'After Hour', detail: 'quoted price', amount: 30, cardAmount: 25, quotedAmount: 30, source: 'QUOTE' }),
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
      serviceLevel: null,
    },
    rateCardId: 'card-1',
    rateCard: { id: 'card-1', name: 'Daraz 2026', isGeneric: false },
    rateCardPriced: true,
    rateCardProblem: null,
    cardChanged: false,
    rateTerms: { card: null, quote: null },
    levyPct: 5,
    taxPct: 13,
    cardOnly: false,
    pickedQuoteId: null,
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
    // Added by the system from the clock, and typeable all the same.
    row({ key: 'svc-ah', kind: 'SERVICE', label: 'After Hour', detail: 'after hours', amount: 25 }),
  ],
});

type OrderQuotes = Awaited<ReturnType<typeof api.getOrderQuotes>>;
type QuoteVersion = OrderQuotes['versions'][number];
type ConsignmentDetail = Awaited<ReturnType<typeof api.getConsignment>>;

/** Only what the version picker reads; the rest of the summary is not its business. */
function quotesOf(
  versions: Array<Pick<QuoteVersion, 'id' | 'ref' | 'version' | 'isCurrent' | 'total'>>,
): OrderQuotes {
  return { versions } as unknown as OrderQuotes;
}

function renderPanel(props: Partial<InvoicePricePanelProps> = {}) {
  const onSwitchSource = vi.fn();
  const onSave = vi.fn();
  const onPickQuote = vi.fn();
  const onReprice = vi.fn();
  const onRemove = vi.fn();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={qc}>
      <InvoicePricePanel
        invoiceId="inv-1"
        line={line()}
        editable
        busy={false}
        canRemove
        onSave={onSave}
        onReprice={onReprice}
        onRemove={onRemove}
        onSwitchSource={onSwitchSource}
        onPickQuote={onPickQuote}
        {...props}
      />
    </QueryClientProvider>,
  );
  return { onSwitchSource, onSave, onPickQuote, onReprice, onRemove, ...view };
}

/** The table row a price line is drawn on, found by the name in its Item cell. */
function rowOf(name: string): HTMLElement {
  const tr = screen.getByText(name).closest('tr');
  if (!tr) throw new Error(`no price row ${name}`);
  return tr;
}

/** The full-width row under a price line carrying its working and the quote's reason. */
function detailOf(name: string): HTMLElement {
  const tr = rowOf(name).nextElementSibling;
  if (!(tr instanceof HTMLElement)) throw new Error(`no detail row under ${name}`);
  return tr;
}

const saveButton = () => screen.queryByRole('button', { name: 'Save changes' });
const discardButton = () => screen.queryByRole('button', { name: 'Discard' });

let quotesSpy: MockInstance<typeof api.getOrderQuotes>;

beforeEach(() => {
  auth.role = 'admin';
  // No saved versions unless a test says so: no picker in the way.
  quotesSpy = vi.spyOn(api, 'getOrderQuotes').mockResolvedValue(quotesOf([]));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('InvoicePricePanel — the frame', () => {
  it('opens on the Price tab, and offers Reprice and Remove beside the order number', () => {
    const { onReprice, onRemove } = renderPanel();

    expect(screen.getByText('DRZ-20261201-0001')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Price$/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: /Job details/ })).toHaveAttribute('aria-selected', 'false');

    fireEvent.click(screen.getByRole('button', { name: /Reprice/ }));
    expect(onReprice).toHaveBeenCalledTimes(1);

    const remove = screen.getByTitle('Remove from invoice');
    expect(remove).toHaveTextContent('Remove');
    fireEvent.click(remove);
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('keeps Remove visible but refused, with its reason, when jobs may not leave the invoice', () => {
    renderPanel({ canRemove: false });
    expect(screen.getByTitle('Re-open the invoice to remove jobs')).toBeDisabled();
  });

  it('names the rate card that priced the job, and opens it; closing reads the invoice again', () => {
    const invalidate = vi.spyOn(QueryClient.prototype, 'invalidateQueries');
    renderPanel();

    expect(screen.queryByText('No rate card')).toBeNull();
    expect(screen.queryByRole('dialog', { name: 'Rate card window' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Rate card: Daraz 2026' }));
    const dialog = screen.getByRole('dialog', { name: 'Rate card window' });
    expect(within(dialog).getByText('Card card-1')).toBeInTheDocument();
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ['invoice', 'inv-1'] });

    // The card may have been edited: whether it now differs is the server's to say.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close card' }));
    expect(screen.queryByRole('dialog', { name: 'Rate card window' })).toBeNull();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['invoice', 'inv-1'] });
  });

  it('names the Generic card like any other', () => {
    renderPanel({
      line: line({ rateCardId: 'gen', rateCard: { id: 'gen', name: 'Generic', isGeneric: true } }),
    });

    fireEvent.click(screen.getByRole('button', { name: 'Rate card: Generic' }));
    expect(within(screen.getByRole('dialog')).getByText('Card gen')).toBeInTheDocument();
  });

  it('keeps the "No rate card" chip, and nothing to open, when no card priced the job', () => {
    renderPanel({ line: line({ rateCardId: null, rateCard: null, rateCardPriced: false }) });

    expect(screen.getByText('No rate card')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Rate card:/ })).toBeNull();
  });

  it('shows "No card price" when the recorded card priced nothing, and still opens that card', () => {
    renderPanel({
      line: line({
        rateCardId: 'card-ae',
        rateCard: { id: 'card-ae', name: 'Apple Express', isGeneric: false },
        rateCardPriced: false,
        rateCardProblem: 'Apple Express has no rate for Car - Generic',
      }),
    });

    expect(screen.queryByRole('button', { name: 'Rate card: Apple Express' })).toBeNull();
    expect(screen.queryByText('Rate card: Apple Express')).toBeNull();
    expect(screen.queryByText('No rate card')).toBeNull();

    const chip = screen.getByRole('button', {
      name: 'No card price · Apple Express has no rate for Car - Generic',
    });
    expect(chip).toHaveAttribute('title', 'Open the Apple Express rate card to add the missing price');

    fireEvent.click(chip);
    expect(within(screen.getByRole('dialog', { name: 'Rate card window' })).getByText('Card card-ae')).toBeInTheDocument();
  });

  it('keeps the blue card chip when an older backend sends no rateCardPriced', () => {
    const legacy = line();
    delete (legacy as Partial<InvoiceLineDto>).rateCardPriced;
    renderPanel({ line: legacy });

    expect(screen.getByRole('button', { name: 'Rate card: Daraz 2026' })).toBeInTheDocument();
    expect(screen.queryByText(/^No card price/)).toBeNull();
  });

  it('says when the card changed after the job was priced, and leaves Reprice to the user', () => {
    const notice =
      'The rate card changed after this job was priced. Reprice to use the new prices, or keep the current price.';
    const first = renderPanel();
    expect(screen.queryByText(notice)).toBeNull();
    first.unmount();

    const { onReprice } = renderPanel({ line: line({ cardChanged: true }) });
    expect(screen.getByText(notice)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reprice/ })).toBeEnabled();
    expect(onReprice).not.toHaveBeenCalled();
  });
});

describe('InvoicePricePanel — a job priced from a quote', () => {
  it('shows rate card, quoted and charged side by side, with the quote and its reasons', () => {
    renderPanel();

    expect(screen.getByText('Rate card')).toBeInTheDocument();
    expect(screen.getByText('Quoted')).toBeInTheDocument();
    expect(screen.getByText('Charged')).toBeInTheDocument();
    expect(screen.getByText('Price from')).toBeInTheDocument();
    expect(screen.getByText('Priced from quote Q-000123 v2 · Sara Khan')).toBeInTheDocument();

    const base = rowOf('Base');
    expect(within(base).getByText('95.00')).toBeInTheDocument();
    expect(within(base).getByText('80.00')).toBeInTheDocument();
    expect(within(base).getByLabelText('Base')).toHaveValue('80.00');
    // Charged from the quote: the Quote half of the switch is the one held down.
    expect(within(base).getByRole('button', { name: 'Use quoted price' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(base).getByRole('button', { name: 'Use card price' })).toHaveAttribute('aria-pressed', 'false');
    expect(
      within(detailOf('Base')).getByText('Quote reason: “Regular customer” — Sara Khan'),
    ).toBeInTheDocument();

    // A missing card price reads as a dash, not 0.00.
    expect(within(rowOf('Levy')).getByText('—')).toBeInTheDocument();
    // The hand-edited row keeps its reason on the wire, but it no longer explains the charge.
    expect(within(rowOf('Tailgate')).getByText('Set by hand')).toBeInTheDocument();
    expect(screen.queryByText(/Kept from the quote/)).not.toBeInTheDocument();

    // The totals of all three sides.
    expect(screen.getByText('189.50')).toBeInTheDocument();
    expect(screen.getByText('181.47')).toBeInTheDocument();
    expect(screen.getByText('$192.81')).toBeInTheDocument();
  });

  it('Use card price charges that row from the rate card', () => {
    const { onSwitchSource } = renderPanel();
    const distance = rowOf('Distance');

    // The side already charged is held down, and pressing it again does nothing.
    const quote = within(distance).getByRole('button', { name: 'Use quoted price' });
    expect(quote).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(quote);
    expect(onSwitchSource).not.toHaveBeenCalled();

    fireEvent.click(within(distance).getByRole('button', { name: 'Use card price' }));
    expect(onSwitchSource).toHaveBeenCalledTimes(1);
    expect(onSwitchSource).toHaveBeenCalledWith('distance', 'CARD');
  });

  it('cannot use a card price that does not exist', () => {
    renderPanel();
    const card = within(rowOf('Levy')).getByRole('button', { name: 'Use card price' });

    expect(card).toBeDisabled();
    expect(card).toHaveAttribute('title', 'No rate card price');
  });

  it('offers the switch on the levy (whose amount cannot be typed over) and the After Hour row', () => {
    renderPanel();

    expect(within(rowOf('Levy')).getByRole('button', { name: 'Use card price' })).toBeInTheDocument();
    expect(within(rowOf('Levy')).queryByRole('textbox', { name: 'Levy' })).toBeNull();
    expect(within(rowOf('After Hour')).getByRole('button', { name: 'Use card price' })).toBeEnabled();
    // Tax is worked out from the rows above: never switched.
    expect(within(rowOf('Tax')).queryByRole('button')).toBeNull();
  });

  it('a row typed over by hand offers both prices back', () => {
    const { onSwitchSource } = renderPanel();
    const tail = rowOf('Tailgate');
    const card = within(tail).getByRole('button', { name: 'Use card price' });
    const quote = within(tail).getByRole('button', { name: 'Use quoted price' });

    expect(card).toHaveAttribute('aria-pressed', 'false');
    expect(quote).toHaveAttribute('aria-pressed', 'false');
    expect(card).toBeEnabled();

    fireEvent.click(quote);
    expect(onSwitchSource).toHaveBeenCalledWith('svc-tail', 'QUOTE');
  });

  it('says where the After Hour charge came from instead of "added by the system"', () => {
    renderPanel();
    expect(within(detailOf('After Hour')).getByText('quoted price')).toBeInTheDocument();
    expect(screen.queryByText('added by the system')).not.toBeInTheDocument();
  });

  it('shows the quote but offers no switch to an operator', () => {
    auth.role = 'operator';
    renderPanel();

    expect(screen.getByText('Rate card')).toBeInTheDocument();
    expect(screen.getByText('Quote reason: “Regular customer” — Sara Khan')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use card price' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Use quoted price' })).toBeNull();
    // Where each charge comes from is still said, in words.
    expect(within(rowOf('Base')).getByText('Quote')).toBeInTheDocument();
    expect(within(rowOf('Tailgate')).getByText('Set by hand')).toBeInTheDocument();
  });

  it('offers no switch once the invoice is approved', () => {
    renderPanel({ editable: false });
    expect(screen.getByText('Approved and locked — un-approve to change anything.')).toBeInTheDocument();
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
    expect(screen.queryByText('Quoted')).toBeNull();
  });

  it('loads the price history only when its tab is opened', async () => {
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
    vi.spyOn(api, 'getConsignment').mockReturnValue(new Promise<ConsignmentDetail>(() => {}));
    vi.spyOn(api, 'getPod').mockReturnValue(new Promise<{ proof: [] }>(() => {}));
    renderPanel();

    expect(spy).toHaveBeenCalledTimes(0);
    // Reading the job is not auditing it.
    fireEvent.click(screen.getByRole('tab', { name: /Job details/ }));
    expect(spy).toHaveBeenCalledTimes(0);

    const tab = screen.getByRole('tab', { name: /Price history/ });
    fireEvent.click(tab);
    expect(tab).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('Quoted $12.50 → Rate card $10.00')).toBeInTheDocument();
    expect(spy).toHaveBeenCalledWith('inv-1', 'line-1');
    expect(screen.getByText('$190.10')).toBeInTheDocument();
    // The tab counts what it holds once loaded.
    await waitFor(() => expect(within(tab).getByText('1')).toBeInTheDocument());
  });
});

describe('InvoicePricePanel — a job priced from the rate card', () => {
  it('renders the plain table: no quote columns, no switches, no price history', () => {
    renderPanel({ line: UNQUOTED });

    expect(screen.getByText('Charged')).toBeInTheDocument();
    expect(screen.queryByText('Rate card')).toBeNull();
    expect(screen.queryByText('Quoted')).toBeNull();
    expect(screen.queryByText('Price from')).toBeNull();
    expect(screen.queryByText(/Priced from quote/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Use card price' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Use quoted price' })).toBeNull();
    expect(screen.getByRole('tab', { name: /Job details/ })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Price history/ })).toBeNull();
    // The After Hour charge the system added says what it is and can be typed over.
    expect(screen.getByText('after hours')).toBeInTheDocument();
    expect(screen.queryByText('added by the system')).toBeNull();
    expect(screen.getByLabelText('After Hour')).toHaveValue('25.00');
  });

  it('offers a tax % even with no tax row yet, and saves only the rate', () => {
    const { onSave } = renderPanel({ line: UNQUOTED });

    const tax = screen.getByLabelText('Tax %');
    expect(tax).toHaveValue('13');
    // Nothing to send until the rate changes.
    expect(saveButton()).toBeNull();

    fireEvent.change(tax, { target: { value: '120' } });
    expect(saveButton()).toBeDisabled();
    expect(tax).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('fix the highlighted values');
    fireEvent.change(tax, { target: { value: 'abc' } });
    expect(saveButton()).toBeDisabled();

    fireEvent.change(tax, { target: { value: '5' } });
    expect(saveButton()).toBeEnabled();
    fireEvent.click(saveButton()!);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0]).toStrictEqual({ taxPct: 5 });
  });
});

describe('InvoicePricePanel — rates, drafts and the save bar', () => {
  it('typing a levy % and saving sends the levy %, never an amount', () => {
    const { onSave } = renderPanel();

    const levy = screen.getByLabelText('Levy %');
    expect(levy).toHaveValue('5');
    // Nothing to send until the rate changes.
    expect(saveButton()).toBeNull();

    fireEvent.change(levy, { target: { value: '7.5' } });
    // The table previews the server's arithmetic: 7.5% of carriage 92.50.
    expect(within(rowOf('Levy')).getByText('6.94')).toBeInTheDocument();
    expect(
      screen.getByText('7.5% of the carriage $92.50 = $6.94 · added before services · tax is worked out after it'),
    ).toBeInTheDocument();

    fireEvent.click(saveButton()!);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0]).toStrictEqual({ levyPct: 7.5 });
  });

  it('offers no inputs and no actions once the invoice is approved', () => {
    renderPanel({ editable: false });

    expect(screen.queryByLabelText('Levy %')).toBeNull();
    expect(screen.queryByLabelText('Tax %')).toBeNull();
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /Add price line/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Reprice/ })).toBeNull();
    expect(screen.queryByTitle('Remove from invoice')).toBeNull();
    // The rates are still read.
    expect(screen.getByText('5%')).toBeInTheDocument();
    expect(screen.getByText('Tax 13%')).toBeInTheDocument();
  });

  it('the After Hour row on a quoted job is typed over and saved with the other services', () => {
    const { onSave } = renderPanel();

    fireEvent.change(screen.getByLabelText('After Hour'), { target: { value: '35' } });
    fireEvent.click(saveButton()!);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0]).toStrictEqual({
      serviceAmounts: [
        { key: 'svc-ah', amount: 35 },
        { key: 'svc-tail', amount: 40 },
      ],
      manualLines: [],
    });
  });

  it('shows the save bar only while something differs, and Discard puts every draft back', () => {
    const { onSwitchSource } = renderPanel();
    const base = screen.getByLabelText('Base');

    expect(saveButton()).toBeNull();
    expect(discardButton()).toBeNull();

    fireEvent.change(base, { target: { value: '90' } });
    expect(screen.getByRole('status')).toHaveTextContent('1 unsaved change');
    expect(saveButton()).toBeEnabled();
    // Switching reprices the row on the server and would throw the draft away.
    const card = within(rowOf('Distance')).getByRole('button', { name: 'Use card price' });
    expect(card).toBeDisabled();
    expect(card).toHaveAttribute('title', 'Save or discard your changes first');
    fireEvent.click(card);
    expect(onSwitchSource).not.toHaveBeenCalled();

    // Typed back to what was saved: nothing to save any more.
    fireEvent.change(base, { target: { value: '80' } });
    expect(saveButton()).toBeNull();

    fireEvent.change(base, { target: { value: '90' } });
    fireEvent.change(screen.getByLabelText('Levy %'), { target: { value: '6' } });
    expect(screen.getByRole('status')).toHaveTextContent('2 unsaved changes');

    fireEvent.click(discardButton()!);
    expect(saveButton()).toBeNull();
    expect(discardButton()).toBeNull();
    expect(screen.getByLabelText('Base')).toHaveValue('80.00');
    expect(screen.getByLabelText('Levy %')).toHaveValue('5');
    expect(within(rowOf('Distance')).getByRole('button', { name: 'Use card price' })).toBeEnabled();
  });

  it('a carriage change sends the carriage rows together and nothing else', () => {
    const { onSave } = renderPanel();

    fireEvent.change(screen.getByLabelText('Base'), { target: { value: '90' } });
    fireEvent.click(saveButton()!);
    expect(onSave.mock.calls[0][0]).toStrictEqual({ baseAmount: 90, distanceAmount: 12.5 });
  });

  it('a price line added by hand is saved with the services, and needs a name', () => {
    const { onSave } = renderPanel();

    fireEvent.click(screen.getByRole('button', { name: /Add price line/ }));
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '15' } });
    // Money with no name would be dropped on save: refused until it has one.
    expect(saveButton()).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText('What is this for?'), { target: { value: 'Toll' } });
    expect(saveButton()).toBeEnabled();
    fireEvent.click(saveButton()!);
    expect(onSave.mock.calls[0][0]).toStrictEqual({
      serviceAmounts: [
        { key: 'svc-ah', amount: 30 },
        { key: 'svc-tail', amount: 40 },
      ],
      manualLines: [{ label: 'Toll', amount: 15 }],
    });
  });
});

describe('InvoicePricePanel — the Job details tab', () => {
  const DETAIL = {
    id: 'c1',
    orderNo: 'DRZ-20261201-0001',
    clientReference: null,
    client: { id: 'cl-1', code: 'DRZ', name: 'Daraz' },
    driver: { id: 'd1', name: 'Imran Ali', code: 'D01', mobile: null },
    status: 'DELIVERED',
    statusLabel: 'Delivered',
    priority: 'NORMAL',
    taskType: 'PICKUP_DELIVERY',
    sender: { name: 'Daraz Warehouse', phone: null, email: null, line1: '1 King St', province: 'ON', city: 'Toronto', postcode: 'M5H 1A1', lat: 43.6487, lng: -79.3817 },
    receiver: { name: 'Ali Raza', phone: null, email: null, line1: '2 Queen St', province: 'ON', city: 'Mississauga', postcode: 'L5B 1A1', lat: null, lng: null },
    pickupAfter: '2026-12-01T12:00:00.000Z',
    pickupBefore: '2026-12-01T14:00:00.000Z',
    deliverAfter: '2026-12-01T14:00:00.000Z',
    deliverBefore: '2026-12-01T17:00:00.000Z',
    assignedAt: '2026-12-01T11:00:00.000Z',
    pickedUpAt: '2026-12-01T13:00:00.000Z',
    deliveredAt: '2026-12-01T15:00:00.000Z',
    generalNote: null,
    serviceLevel: { id: 'sl-1', name: 'Expedite' },
    freightItem: null,
    additionalServices: [],
    items: [
      { id: 'i1', barcode: 'REF-1', description: 'Phones', qty: 2, weightLb: 10, lengthIn: 12, widthIn: 10, heightIn: 8, cubic: 0.0157 },
    ],
    timeline: [
      { id: 't1', fromStatus: 'EN_ROUTE_TO_PICKUP', toStatus: 'AT_PICKUP', fromStatusLabel: 'En route to pickup', toStatusLabel: 'At pickup', driver: { id: 'd1', name: 'Imran Ali' }, actorEmail: null, note: null, recordedAt: '2026-12-01T12:00:00.000Z' },
      { id: 't2', fromStatus: 'EN_ROUTE_TO_DELIVERY', toStatus: 'AT_DELIVERY', fromStatusLabel: 'En route to delivery', toStatusLabel: 'At delivery', driver: { id: 'd1', name: 'Imran Ali' }, actorEmail: null, note: null, recordedAt: '2026-12-01T14:20:00.000Z' },
    ],
    createdAt: '2026-11-30T10:00:00.000Z',
    hasReleaseLetter: false,
  } as unknown as ConsignmentDetail;

  it('loads the job only when opened, and shows each stop\'s wait, then the total, free and charged minutes', async () => {
    const detailSpy = vi.spyOn(api, 'getConsignment').mockResolvedValue(DETAIL);
    const podSpy = vi.spyOn(api, 'getPod').mockResolvedValue({ proof: [] });
    renderPanel({
      line: line({
        waitMinutes: 100,
        pickupWaitMinutes: 60,
        deliveryWaitMinutes: 40,
        freeWaitMinutes: 50,
        chargedWaitMinutes: 50,
      }),
    });

    expect(detailSpy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: /Job details/ }));
    expect(screen.getByRole('tab', { name: /Job details/ })).toHaveAttribute('aria-selected', 'true');

    // The fetched order replaces the invoice's snapshot once it arrives.
    expect(await screen.findByText('Daraz Warehouse')).toBeInTheDocument();
    expect(detailSpy).toHaveBeenCalledWith('c1');
    expect(podSpy).toHaveBeenCalledWith('c1');

    const waiting = screen.getByText('Waiting').closest('section');
    if (!waiting) throw new Error('no Waiting section');
    // A header, one row per stop, then the job-wide total, free and charged minutes.
    expect(within(waiting).getAllByRole('row')).toHaveLength(6);
    const minutesOf = (label: string) => {
      const tr = within(waiting).getByText(label).closest('tr');
      if (!tr) throw new Error(`no ${label} row`);
      return tr.lastElementChild?.textContent;
    };
    expect(minutesOf('Pickup')).toBe('60');
    expect(minutesOf('Delivery')).toBe('40');
    // Pickup + delivery, with the free minutes taken off that sum once.
    expect(minutesOf('Total')).toBe('100');
    expect(minutesOf('Free')).toBe('50');
    expect(minutesOf('Charged')).toBe('50');
    // The Price tab's own "Charged" column is hidden behind this tab, not shown twice.
    expect(screen.queryByRole('columnheader', { name: 'Charged' })).toBeNull();

    // The price table stays mounted behind it (so unsaved edits survive), but hidden.
    expect(screen.queryByRole('textbox', { name: 'Levy %' })).toBeNull();
    expect(screen.getByLabelText('Levy %').closest('[hidden]')).not.toBeNull();
  });

  it('shows a dash, not 0, for wait figures the job does not have', async () => {
    vi.spyOn(api, 'getConsignment').mockResolvedValue(DETAIL);
    vi.spyOn(api, 'getPod').mockResolvedValue({ proof: [] });
    renderPanel();

    fireEvent.click(screen.getByRole('tab', { name: /Job details/ }));
    await screen.findByText('Daraz Warehouse');

    const waiting = screen.getByText('Waiting').closest('section');
    if (!waiting) throw new Error('no Waiting section');
    for (const label of ['Total', 'Free', 'Charged']) {
      const tr = within(waiting).getByText(label).closest('tr');
      expect(tr?.lastElementChild?.textContent).toBe('—');
    }
  });
});

describe('InvoicePricePanel — choosing the quote version', () => {
  const VERSIONS = [
    { id: 'q3', ref: 'Q-000123', version: 3, isCurrent: true, total: 199.99 },
    { id: 'q1', ref: 'Q-000123', version: 2, isCurrent: false, total: 181.47 },
  ];

  it('an admin prices the job from another version, or from the rate card', async () => {
    quotesSpy.mockResolvedValue(quotesOf(VERSIONS));
    const { onPickQuote } = renderPanel();

    const picker = await screen.findByLabelText('Priced from');
    expect(quotesSpy).toHaveBeenCalledWith('c1');
    expect(picker).toHaveValue('q1');
    expect(screen.getByRole('option', { name: 'Q-000123 v3 · current · $199.99' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Q-000123 v2 · $181.47' })).toBeInTheDocument();

    fireEvent.change(picker, { target: { value: 'q3' } });
    expect(onPickQuote).toHaveBeenLastCalledWith('q3');

    fireEvent.change(picker, { target: { value: '__card__' } });
    expect(onPickQuote).toHaveBeenLastCalledWith(null);
  });

  it('shows "Rate card price" as chosen on a job set to the card only', async () => {
    quotesSpy.mockResolvedValue(quotesOf(VERSIONS));
    renderPanel({ line: { ...UNQUOTED, cardOnly: true } });

    expect(await screen.findByLabelText('Priced from')).toHaveValue('__card__');
    // A job switched to the card keeps a history worth reading.
    expect(screen.getByRole('tab', { name: /Price history/ })).toBeInTheDocument();
  });

  it('shows "Rate card price" as chosen when the picked quote did not fit and the card priced the job', async () => {
    quotesSpy.mockResolvedValue(quotesOf(VERSIONS));
    renderPanel({
      line: {
        ...UNQUOTED,
        quote: { id: 'q9', ref: 'Q-000124', version: 1, createdAt: '2026-11-30T12:00:00.000Z', createdBy: 'Sara Khan' },
        quoteNote: 'Quote Q-000124 v1 is for TCS · Expedite, order is Daraz · Expedite — priced from rate card.',
      },
    });

    const picker = await screen.findByLabelText('Priced from');
    expect(picker).toHaveValue('__card__');
    // The refused version is not offered as if it were in use.
    expect(screen.queryByRole('option', { name: 'Q-000124 v1' })).toBeNull();
  });

  it('still offers the version in use when the list has not caught up with it', async () => {
    quotesSpy.mockResolvedValue(quotesOf([VERSIONS[0]]));
    renderPanel();

    expect(await screen.findByLabelText('Priced from')).toHaveValue('q1');
    expect(screen.getByRole('option', { name: 'Q-000123 v2' })).toBeInTheDocument();
  });

  it('refuses the rate card when it has no price for the job', async () => {
    quotesSpy.mockResolvedValue(quotesOf(VERSIONS));
    renderPanel({ line: line({ cardGrandTotal: null }) });

    await screen.findByLabelText('Priced from');
    expect(screen.getByRole('option', { name: 'Rate card price — no card price' })).toBeDisabled();
  });

  it('is not offered to an operator, who keeps the badge', async () => {
    auth.role = 'operator';
    quotesSpy.mockResolvedValue(quotesOf(VERSIONS));
    renderPanel();

    expect(screen.getByText('Priced from quote Q-000123 v2 · Sara Khan')).toBeInTheDocument();
    expect(screen.queryByLabelText('Priced from')).toBeNull();
    expect(quotesSpy).not.toHaveBeenCalled();
  });

  it('is not offered once the invoice is approved', () => {
    quotesSpy.mockResolvedValue(quotesOf(VERSIONS));
    renderPanel({ editable: false });

    expect(screen.queryByLabelText('Priced from')).toBeNull();
    expect(quotesSpy).not.toHaveBeenCalled();
  });
});
