import { useState } from 'react';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QuoteCalcDto, QuoteTotalsDto } from '@/lib/api';

const calculateQuote = vi.fn();
vi.mock('@/lib/api', () => ({
  api: { calculateQuote: (...args: unknown[]) => calculateQuote(...args) },
}));

import { QuoteEditor } from '../components/QuoteEditor';
import { EMPTY_DRAFT, type QuoteDraft, type QuoteInputs } from '../quoteDraft';
import { DRAFT_CLEARED_NOTICE, useQuoteDraft, type UseQuoteDraft } from '../useQuoteDraft';

const CARD_TOTALS: QuoteTotalsDto = {
  lines: [
    { key: 'base', kind: 'BASE', label: 'Base price', detail: null, amount: 80 },
    { key: 'distance', kind: 'DISTANCE', label: 'Distance', detail: '30 km, 0 free x 2.00', amount: 60 },
    { key: 'service:lg', kind: 'SERVICE', label: 'Lift Gate', detail: null, amount: 5 },
    { key: 'tax', kind: 'TAX', label: 'Tax 13%', detail: '13% of $145.00', amount: 18.85 },
  ],
  subTotal: 145,
  taxAmount: 18.85,
  total: 163.85,
};
const FINAL_TOTALS: QuoteTotalsDto = {
  lines: [
    { key: 'base', kind: 'BASE', label: 'Base price', detail: null, amount: 80 },
    { key: 'distance', kind: 'DISTANCE', label: 'Distance', detail: '30 km, 0 free x 2.50', amount: 75 },
    { key: 'service:lg', kind: 'SERVICE', label: 'Lift Gate', detail: null, amount: 2 },
    { key: 'tax', kind: 'TAX', label: 'Tax 13%', detail: '13% of $157.00', amount: 20.41 },
  ],
  subTotal: 157,
  taxAmount: 20.41,
  total: 177.41,
};

function calc(over: Partial<QuoteCalcDto> = {}): QuoteCalcDto {
  const v = (n: number) => ({ card: n, final: n, changed: false });
  return {
    inputsKey: 'k',
    calcHash: 'a'.repeat(64),
    client: { id: 'cl1', name: 'Apple Express', code: 'APX', taxExempt: false },
    serviceLevel: { id: 'sl1', name: 'Expedite' },
    match: {
      status: 'MATCHED',
      reasonCode: null,
      message: null,
      pricedOn: '2026-12-07',
      card: { id: 'rc1', name: 'Apple 2026' },
      zone: { id: 'z1', name: 'Toronto Core', matched: 'M5E', via: 'FSA' },
      zoneListName: 'GTA',
      routeRateId: 'rr1',
    },
    distance: { km: 30, metres: 30000, source: 'GOOGLE', problem: null, message: null },
    afterHours: {
      available: true,
      serviceId: 'ah',
      name: 'After Hour Charge',
      suggested: false,
      included: false,
      lockedOn: false,
      inside: false,
      note: 'Pickup and deliver-by are inside business hours (after hours: weekdays 18:00–08:00, weekends all day).',
      needsTimes: false,
    },
    values: {
      base: v(80),
      freeKm: v(0),
      ratePerKm: v(2),
      freeWaitMinutes: v(50),
      waitRatePerMinute: v(0.75),
      levyPct: v(0),
    },
    services: [
      { additionalServiceId: 'lg', name: 'Lift Gate', isAfterHours: false, cardPrice: 5, cardSource: 'CARD', price: 5, changed: false },
    ],
    autoReason: null,
    needsReason: [],
    taxPct: 13,
    currency: 'CAD',
    card: CARD_TOTALS,
    final: CARD_TOTALS,
    waitingTerms: {
      freeMinutes: 50,
      ratePerMinute: 0.75,
      text: 'Waiting is not in this total. First 50 min free, then $0.75/min — charged on the invoice from the actual wait.',
    },
    blockers: [],
    complete: true,
    warnings: [],
    ...over,
  };
}

const NO_MATCH_MESSAGE = 'No matching rate card — Jane Doe has no rate card';
function noMatchCalc(): QuoteCalcDto {
  const n = (final: number | null) => ({ card: null, final, changed: false });
  return calc({
    client: { id: 'c-jane', name: 'Jane Doe', code: 'JD', taxExempt: false },
    match: {
      status: 'NO_MATCH',
      reasonCode: 'NO_CARD',
      message: NO_MATCH_MESSAGE,
      pricedOn: '2026-12-07',
      card: null,
      zone: null,
      zoneListName: null,
      routeRateId: null,
    },
    values: {
      base: n(60),
      freeKm: n(0),
      ratePerKm: n(1.5),
      freeWaitMinutes: n(30),
      waitRatePerMinute: n(0.5),
      levyPct: n(0),
    },
    autoReason: NO_MATCH_MESSAGE,
    card: null,
    final: FINAL_TOTALS,
  });
}

/** A UseQuoteDraft whose draft really updates, with a fixed calculation. */
function Harness(props: {
  calc: QuoteCalcDto | null;
  stale?: boolean;
  calculating?: boolean;
  error?: string | null;
  missing?: string[];
  initial?: QuoteDraft;
  spies?: Partial<UseQuoteDraft>;
  hint?: string;
}) {
  const [draft, setDraft] = useState<QuoteDraft>(props.initial ?? EMPTY_DRAFT);
  const quote: UseQuoteDraft = {
    draft,
    calc: props.calc,
    calculating: props.calculating ?? false,
    error: props.error ?? null,
    stale: props.stale ?? false,
    missing: props.missing ?? [],
    blockers: [],
    notice: null,
    setValue: (f, v) =>
      setDraft((d) => {
        const overrides = { ...d.overrides };
        if (v === null) delete overrides[f];
        else overrides[f] = v;
        return { ...d, overrides };
      }),
    setServicePrice: (id, v) =>
      setDraft((d) => {
        const serviceOverrides = { ...d.serviceOverrides };
        if (v === null) delete serviceOverrides[id];
        else serviceOverrides[id] = v;
        return { ...d, serviceOverrides };
      }),
    setReason: (k, t) => setDraft((d) => ({ ...d, reasons: { ...d.reasons, [k]: t } })),
    setAfterHours: (v) => setDraft((d) => ({ ...d, afterHours: v })),
    setTypedKm: vi.fn(),
    setDiscountPct: vi.fn(),
    recalculate: vi.fn(async () => null),
    reset: vi.fn(),
    ...props.spies,
  };
  return <QuoteEditor quote={quote} afterHoursTimesHint={props.hint} />;
}

const REASON = 'Why is this different from the rate card?';

describe('QuoteEditor', () => {
  it('shows only what is missing', () => {
    render(<Harness calc={calc()} missing={['Service level', 'Drop postcode']} />);
    expect(screen.getByText('Before this can be priced: Service level, Drop postcode')).toBeInTheDocument();
    expect(screen.queryByText('Recalculate')).not.toBeInTheDocument();
  });

  it('says it is working while there is no calculation yet', () => {
    render(<Harness calc={null} calculating />);
    expect(screen.getByText('Working out the price…')).toBeInTheDocument();
  });

  it('shows the error and Recalculate when the first calculation failed', () => {
    const recalculate = vi.fn(async () => null);
    render(<Harness calc={null} error="Google is down" spies={{ recalculate }} />);
    expect(screen.getByText('Google is down')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Recalculate/ }));
    expect(recalculate).toHaveBeenCalledTimes(1);
  });

  it('shows the card match line', () => {
    render(<Harness calc={calc()} />);
    expect(screen.getByText(/Apple 2026 · zone Toronto Core \(by FSA\) · priced for 2026-12-07/)).toBeInTheDocument();
  });

  it('NO_MATCH: shows the message and automatic reasons for the five carriage values', () => {
    render(<Harness calc={noMatchCalc()} />);
    expect(screen.getByText(NO_MATCH_MESSAGE)).toBeInTheDocument();
    expect(
      screen.getByText('Type the five carriage values below. Levy starts at 0%. Services are at standard price.'),
    ).toBeInTheDocument();
    expect(screen.getAllByText(`Automatic: ${NO_MATCH_MESSAGE}`)).toHaveLength(5);
    expect(screen.queryByPlaceholderText(REASON)).not.toBeInTheDocument();
    // No card column and no comparison chip without a card.
    expect(screen.queryByText(/vs rate card/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('totals-Rate card')).not.toBeInTheDocument();
  });

  it('asks for a reason as soon as a value differs from the card, and offers Reset', () => {
    render(<Harness calc={calc()} />);
    expect(screen.queryByPlaceholderText(REASON)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Price per km (quote)'), { target: { value: '2.5' } });
    const reason = screen.getByLabelText('Reason for Price per km');
    expect(reason).toHaveAttribute('placeholder', REASON);
    fireEvent.change(reason, { target: { value: 'Long haul' } });
    expect(reason).toHaveValue('Long haul');
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(screen.queryByPlaceholderText(REASON)).not.toBeInTheDocument();
  });

  it('a value typed equal to the card is not a change', () => {
    render(<Harness calc={calc()} />);
    fireEvent.change(screen.getByLabelText('Price per km (quote)'), { target: { value: '2.00001' } });
    expect(screen.queryByPlaceholderText(REASON)).not.toBeInTheDocument();
  });

  it('asks for a reason when a service price differs from its card price', () => {
    render(<Harness calc={calc()} />);
    expect(screen.getByText('Additional services')).toBeInTheDocument();
    expect(screen.getByText('card')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Lift Gate (quote)'), { target: { value: '2' } });
    expect(screen.getByLabelText('Reason for Lift Gate')).toBeInTheDocument();
  });

  it('flags a stale price', () => {
    render(<Harness calc={calc()} stale />);
    expect(screen.getByText('Prices are out of date — Recalculate before saving.')).toBeInTheDocument();
  });

  it('renders both totals and the vs rate card chip', () => {
    render(<Harness calc={calc({ final: FINAL_TOTALS })} />);
    expect(screen.getByTestId('totals-Rate card')).toBeInTheDocument();
    expect(screen.getByTestId('totals-This quote')).toBeInTheDocument();
    expect(screen.getAllByText('Sub total')).toHaveLength(2);
    expect(screen.getByText('$163.85')).toBeInTheDocument();
    expect(screen.getByText('$177.41')).toBeInTheDocument();
    expect(screen.getByText('+$13.56 vs rate card')).toBeInTheDocument();
    expect(screen.getByText(/Waiting is not in this total/)).toBeInTheDocument();
  });

  it('offers a typed distance when Google could not measure it', () => {
    const setTypedKm = vi.fn();
    render(
      <Harness
        calc={calc({
          distance: {
            km: null,
            metres: null,
            source: null,
            problem: 'UNAVAILABLE',
            message: "Google couldn't be reached to measure the distance.",
          },
        })}
        spies={{ setTypedKm }}
      />,
    );
    expect(screen.getByText("Google couldn't be reached to measure the distance.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Driving distance (km)'), { target: { value: '12.5' } });
    expect(setTypedKm).toHaveBeenLastCalledWith(12.5);
  });

  it('After Hour: suggestion, the reason when overruled, and the times hint', () => {
    render(
      <Harness
        calc={calc({
          afterHours: {
            ...calc().afterHours,
            suggested: true,
            included: true,
            needsTimes: true,
            note: 'Pickup 19:30 Mon falls in after hours (weekdays 18:00–08:00, weekends all day).',
          },
          services: [
            ...calc().services,
            { additionalServiceId: 'ah', name: 'After Hour Charge', isAfterHours: true, cardPrice: 45, cardSource: 'STANDARD', price: 45, changed: false },
          ],
        })}
        hint="Set the pickup-after and deliver-by times on the Order tab."
      />,
    );
    expect(screen.getByText('Add After Hour Charge')).toBeInTheDocument();
    expect(screen.getByText('Suggested: add it')).toBeInTheDocument();
    expect(screen.getByText(/falls in after hours/)).toBeInTheDocument();
    expect(screen.getByText('Set the pickup-after and deliver-by times on the Order tab.')).toBeInTheDocument();
    // The After Hour row is priced in its own block, not in the services grid.
    expect(screen.getByLabelText('After Hour Charge (quote)')).toHaveValue(45);
    expect(screen.queryByLabelText('Reason for After Hour Charge')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch'));
    expect(screen.getByLabelText('Reason for After Hour Charge')).toBeInTheDocument();
    expect(screen.queryByLabelText('After Hour Charge (quote)')).not.toBeInTheDocument();
  });

  it('a charge ticked on the order is locked on and needs no reason', () => {
    render(
      <Harness
        calc={calc({ afterHours: { ...calc().afterHours, suggested: false, included: true, lockedOn: true } })}
      />,
    );
    expect(screen.getByText('Ticked on the order')).toBeInTheDocument();
    expect(screen.getByRole('switch')).toBeDisabled();
    expect(screen.queryByLabelText('Reason for After Hour Charge')).not.toBeInTheDocument();
  });
});

/* ---------------------------------------------------------------- the hook */

const INPUTS: QuoteInputs = {
  clientId: 'cl1',
  clientName: 'Apple Express',
  serviceLevelId: 'sl1',
  additionalServiceIds: ['lg'],
  pickup: { line1: '100 City Centre Dr', city: 'Mississauga', province: 'ON', postcode: 'L5B 2C9', lat: 43.5931, lng: -79.6424 },
  drop: { line1: '1 Yonge St', city: 'Toronto', province: 'ON', postcode: 'M5E 1E5', lat: 43.6426, lng: -79.3743 },
  pickupAfter: null,
  deliverBefore: null,
};

describe('useQuoteDraft', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    calculateQuote.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const flush = async (ms = 600) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };

  it('calculates 600 ms after it is enabled, and draft edits only make it stale', async () => {
    calculateQuote.mockResolvedValue(calc());
    const { result } = renderHook(() => useQuoteDraft({ inputs: INPUTS, enabled: true }));
    expect(result.current.stale).toBe(true);
    await flush(599);
    expect(calculateQuote).not.toHaveBeenCalled();
    await flush(1);
    expect(calculateQuote).toHaveBeenCalledTimes(1);
    expect(result.current.calc).not.toBeNull();
    expect(result.current.stale).toBe(false);

    act(() => result.current.setValue('ratePerKm', 2.5));
    expect(result.current.stale).toBe(true);
    await flush(2000);
    expect(calculateQuote).toHaveBeenCalledTimes(1);

    act(() => result.current.setValue('ratePerKm', null));
    expect(result.current.stale).toBe(false);
  });

  it('does not calculate while disabled or incomplete', async () => {
    calculateQuote.mockResolvedValue(calc());
    const { rerender } = renderHook((p: { enabled: boolean; inputs: QuoteInputs }) => useQuoteDraft(p), {
      initialProps: { enabled: false, inputs: INPUTS },
    });
    await flush(1000);
    expect(calculateQuote).not.toHaveBeenCalled();
    rerender({ enabled: true, inputs: { ...INPUTS, serviceLevelId: '' } });
    await flush(1000);
    expect(calculateQuote).not.toHaveBeenCalled();
    rerender({ enabled: true, inputs: INPUTS });
    await flush(600);
    expect(calculateQuote).toHaveBeenCalledTimes(1);
  });

  it('keeps only the newest response', async () => {
    let resolveFirst: (v: QuoteCalcDto) => void = () => {};
    calculateQuote
      .mockImplementationOnce(() => new Promise<QuoteCalcDto>((r) => (resolveFirst = r)))
      .mockResolvedValueOnce(calc({ calcHash: 'b'.repeat(64) }));
    const { result } = renderHook(() => useQuoteDraft({ inputs: INPUTS, enabled: true }));
    await flush(600);
    await act(async () => {
      await result.current.recalculate();
    });
    expect(result.current.calc?.calcHash).toBe('b'.repeat(64));
    await act(async () => {
      resolveFirst(calc({ calcHash: 'c'.repeat(64) }));
    });
    expect(result.current.calc?.calcHash).toBe('b'.repeat(64));
  });

  it('keeps the last good price on an error and stays stale', async () => {
    calculateQuote.mockResolvedValueOnce(calc()).mockRejectedValueOnce(new Error('Server said no'));
    const { result } = renderHook(() => useQuoteDraft({ inputs: INPUTS, enabled: true }));
    await flush(600);
    act(() => result.current.setValue('base', 90));
    await act(async () => {
      await result.current.recalculate();
    });
    expect(result.current.error).toBe('Server said no');
    expect(result.current.calc).not.toBeNull();
    expect(result.current.stale).toBe(true);
  });

  it('clears price edits when the customer changes, but not when a reset baseline fills in', async () => {
    calculateQuote.mockResolvedValue(calc());
    const seeded: QuoteDraft = { ...EMPTY_DRAFT, overrides: { base: 90 }, reasons: { base: 'Regular' } };
    const unpicked: QuoteInputs = { ...INPUTS, clientId: null, clientName: '' };
    const { result, rerender } = renderHook((p: { inputs: QuoteInputs }) => useQuoteDraft({ ...p, enabled: true }), {
      initialProps: { inputs: unpicked },
    });

    // A form that fills in after the open render is not a change.
    act(() => result.current.reset(seeded, INPUTS));
    rerender({ inputs: INPUTS });
    expect(result.current.draft.overrides).toEqual({ base: 90 });
    expect(result.current.notice).toBeNull();

    // A real customer change is.
    rerender({ inputs: { ...INPUTS, clientId: 'cl2', clientName: 'Daraz' } });
    expect(result.current.draft.overrides).toEqual({});
    expect(result.current.draft.reasons).toEqual({});
    expect(result.current.notice).toBe(DRAFT_CLEARED_NOTICE);
  });

  it('forgets a typed distance when a pin moves', () => {
    const { result, rerender } = renderHook((p: { inputs: QuoteInputs }) => useQuoteDraft({ ...p, enabled: false }), {
      initialProps: { inputs: INPUTS },
    });
    act(() => result.current.setTypedKm(12));
    rerender({ inputs: { ...INPUTS, drop: { ...INPUTS.drop!, lat: 43.65 } } });
    expect(result.current.draft.typedKm).toBeNull();
  });
});
