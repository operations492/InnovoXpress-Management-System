import { describe, expect, it } from 'vitest';
import type { QuoteCalcDto, StoredQuoteDto, QuoteTotalsDto } from '@/lib/api';
import { EMPTY_TASK_FORM, defaultWindows, missingRequired, type TaskFormValues } from '@/domain/schemas';
import { fullStamp, toIsoOrUndefined } from '@/domain/mappers';
import {
  EMPTY_DRAFT,
  EMPTY_INPUTS,
  calcKey,
  draftFromStoredQuote,
  formValuesFromInputs,
  missingQuoteInputs,
  pinsKey,
  quoteInputsFromForm,
  sameValue,
  saveBlockers,
  toCalculatePayload,
  toSaveOrderPayload,
  toSaveQuickPayload,
  type QuoteInputs,
} from '../quoteDraft';
import { formatKm, formatValue, money, signedMoney, who } from '../format';

const CLIENTS = [
  { id: 'cl1', name: 'Apple Express' },
  { id: 'cl2', name: 'Daraz' },
];

function form(over: Partial<TaskFormValues> = {}): TaskFormValues {
  return { ...EMPTY_TASK_FORM, ...defaultWindows(), ...over };
}

const PINNED: Partial<TaskFormValues> = {
  clientId: 'cl1',
  merchant: 'Apple Express',
  serviceLevelId: 'sl1',
  dispatchAddress: ' 100 City Centre Dr ',
  dispatchCity: 'Mississauga',
  dispatchProvince: 'ON',
  dispatchPostcode: 'L5B 2C9',
  dispatchLat: 43.5931,
  dispatchLng: -79.6424,
  dest: '1 Yonge St',
  destCity: 'Toronto',
  destProvince: 'ON',
  destPostcode: 'M5E 1E5',
  destLat: 43.6426,
  destLng: -79.3743,
};

const COMPLETE: QuoteInputs = {
  clientId: 'cl1',
  clientName: 'Apple Express',
  serviceLevelId: 'sl1',
  additionalServiceIds: ['lg'],
  pickup: { line1: '100 City Centre Dr', city: 'Mississauga', province: 'ON', postcode: 'L5B 2C9', lat: 43.5931, lng: -79.6424 },
  drop: { line1: '1 Yonge St', city: 'Toronto', province: 'ON', postcode: 'M5E 1E5', lat: 43.6426, lng: -79.3743 },
  pickupAfter: null,
  deliverBefore: null,
};

const TOTALS: QuoteTotalsDto = { lines: [], subTotal: 0, taxAmount: 0, total: 0 };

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
      zone: { id: 'z1', name: 'Toronto', matched: 'M5E', via: 'FSA' },
      zoneListName: 'GTA',
      routeRateId: 'rr1',
    },
    distance: { km: 30, metres: 30000, source: 'GOOGLE', problem: null, message: null },
    afterHours: {
      available: true,
      serviceId: 'ah',
      name: 'After Hour Charge',
      suggested: null,
      included: false,
      lockedOn: false,
      inside: null,
      note: null,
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
    card: TOTALS,
    final: TOTALS,
    waitingTerms: { freeMinutes: 50, ratePerMinute: 0.75, text: 'Waiting…' },
    blockers: [],
    complete: true,
    warnings: [],
    ...over,
  };
}

describe('quoteInputsFromForm', () => {
  it('reads no customer picked as clientId null, and asks for the customer first', () => {
    const i = quoteInputsFromForm(form({ ...PINNED, clientId: '', merchant: '' }), CLIENTS);
    expect(i.clientId).toBeNull();
    expect(i.clientName).toBe('');
    expect(missingQuoteInputs(i)).toEqual(['Customer']);
  });

  it("reads the form's customer id, with the reference list's current name", () => {
    const i = quoteInputsFromForm(
      form({ ...PINNED, clientId: 'cl2', merchant: 'Daraz (old name)', additionalServices: ['lg'] }),
      CLIENTS,
    );
    expect(i.clientId).toBe('cl2');
    expect(i.clientName).toBe('Daraz');
    expect(i.serviceLevelId).toBe('sl1');
    expect(i.additionalServiceIds).toEqual(['lg']);
    expect(i.pickup).toEqual({
      line1: '100 City Centre Dr',
      city: 'Mississauga',
      province: 'ON',
      postcode: 'L5B 2C9',
      lat: 43.5931,
      lng: -79.6424,
    });
    // The form's four windows are mandatory, so both quoted times are set (ISO).
    expect(i.pickupAfter).toMatch(/Z$/);
    expect(i.deliverBefore).toMatch(/Z$/);
  });

  it("keeps the form's name for a customer not in the reference list yet (just added)", () => {
    const i = quoteInputsFromForm(form({ ...PINNED, clientId: 'c-new', merchant: 'Jane Doe' }), CLIENTS);
    expect(i.clientId).toBe('c-new');
    expect(i.clientName).toBe('Jane Doe');
  });

  it('leaves an unpinned pickup null', () => {
    const i = quoteInputsFromForm(form({ ...PINNED, dispatchLat: null, dispatchLng: null }), CLIENTS);
    expect(i.pickup).toBeNull();
    expect(missingQuoteInputs(i)).toEqual(['Pickup address (map pin)']);
  });

  it('keeps a pinned drop with a blank postcode and asks only for the postcode', () => {
    const i = quoteInputsFromForm(form({ ...PINNED, destPostcode: '  ' }), CLIENTS);
    expect(i.drop).not.toBeNull();
    expect(i.drop?.postcode).toBe('');
    const missing = missingQuoteInputs(i);
    expect(missing).toContain('Drop postcode');
    expect(missing).not.toContain('Drop address (map pin)');
  });
});

describe('missingQuoteInputs', () => {
  it('lists in the fixed order, the customer first', () => {
    expect(missingQuoteInputs(EMPTY_INPUTS)).toEqual([
      'Customer',
      'Service level',
      'Pickup address (map pin)',
      'Drop address (map pin)',
    ]);
    expect(missingQuoteInputs({ ...COMPLETE, serviceLevelId: '', drop: { ...COMPLETE.drop!, postcode: '' } })).toEqual([
      'Service level',
      'Drop postcode',
    ]);
    expect(missingQuoteInputs(COMPLETE)).toEqual([]);
  });
});

describe('a quote needs a customer', () => {
  it('cannot build a calculate body without one', () => {
    expect(() => toCalculatePayload({ ...COMPLETE, clientId: null, clientName: '' }, EMPTY_DRAFT)).toThrow(/Customer/);
    expect(toCalculatePayload(COMPLETE, EMPTY_DRAFT).clientId).toBe('cl1');
  });
});

describe('toCalculatePayload', () => {
  it('drops service overrides for services no longer on the job, keeping the After Hour one', () => {
    const d = { ...EMPTY_DRAFT, serviceOverrides: { lg: 2, gone: 9, ah: 45 } };
    expect(toCalculatePayload(COMPLETE, d).serviceOverrides).toEqual([{ additionalServiceId: 'lg', price: 2 }]);
    expect(toCalculatePayload(COMPLETE, d, 'ah').serviceOverrides).toEqual([
      { additionalServiceId: 'ah', price: 45 },
      { additionalServiceId: 'lg', price: 2 },
    ]);
  });

  it('sends only the strict address keys, rounds overrides and refuses incomplete inputs', () => {
    const extra = { ...COMPLETE, pickup: { ...COMPLETE.pickup!, label: 'x' } as unknown as QuoteInputs['pickup'] };
    const p = toCalculatePayload(extra, {
      ...EMPTY_DRAFT,
      overrides: { freeWaitMinutes: 50.4, ratePerKm: 2.500049 },
      typedKm: 0,
    });
    expect(Object.keys(p.pickup).sort()).toEqual(['city', 'lat', 'line1', 'lng', 'postcode', 'province']);
    expect(p.overrides).toEqual({ ratePerKm: 2.5, freeWaitMinutes: 50 });
    expect(p.typedKm).toBeNull();
    expect(() => toCalculatePayload(EMPTY_INPUTS, EMPTY_DRAFT)).toThrow();
  });

  it('gives the same calcKey whatever order values were edited in', () => {
    const a = { ...EMPTY_DRAFT, overrides: { base: 90, ratePerKm: 2.5 } };
    const b = { ...EMPTY_DRAFT, overrides: { ratePerKm: 2.5, base: 90 } };
    expect(calcKey(COMPLETE, a)).toBe(calcKey(COMPLETE, b));
    expect(calcKey(COMPLETE, a)).not.toBe(calcKey(COMPLETE, EMPTY_DRAFT));
  });
});

describe('save bodies', () => {
  it('sends only the reasons the calculation asked for, and the After Hour state it priced', () => {
    const c = calc({
      needsReason: [{ key: 'ratePerKm', label: 'Price per km' }],
      afterHours: { ...calc().afterHours, included: true, suggested: true },
    });
    const d = { ...EMPTY_DRAFT, overrides: { ratePerKm: 2.5 }, reasons: { ratePerKm: ' Long haul ', base: 'stale' } };
    const order = toSaveOrderPayload(d, c, { fromQuickQuote: true, sourceQuoteId: 'q1' });
    expect(order).toEqual({
      afterHours: true,
      typedKm: null,
      overrides: { ratePerKm: 2.5 },
      serviceOverrides: [],
      reasons: { ratePerKm: 'Long haul' },
      calcHash: 'a'.repeat(64),
      fromQuickQuote: true,
      sourceQuoteId: 'q1',
    });
    const quick = toSaveQuickPayload(COMPLETE, d, c, 'Q-000012');
    expect(quick.ref).toBe('Q-000012');
    expect(quick.reasons).toEqual({ ratePerKm: 'Long haul' });
    expect('ref' in toSaveQuickPayload(COMPLETE, d, c, null)).toBe(false);
  });
});

describe('saveBlockers', () => {
  it('orders missing, recalculate, server blockers, then reasons', () => {
    expect(saveBlockers(null, EMPTY_DRAFT, true, ['Service level'])).toEqual(['Service level', 'Recalculate the quote']);
    const c = calc({
      blockers: ['Enter: Base price'],
      needsReason: [
        { key: 'base', label: 'Base price' },
        { key: 'service:lg', label: 'Lift Gate' },
      ],
    });
    const d = { ...EMPTY_DRAFT, reasons: { base: 'ab', 'service:lg': 'Customer asked' } };
    expect(saveBlockers(c, d, false, [])).toEqual(['Enter: Base price', 'Reason for Base price']);
    expect(saveBlockers(c, { ...d, reasons: { ...d.reasons, base: 'abc' } }, true, [])).toEqual([
      'Recalculate the quote',
      'Enter: Base price',
    ]);
  });
});

describe('draftFromStoredQuote', () => {
  const stored = (over: Partial<StoredQuoteDto> = {}): StoredQuoteDto => {
    const c = calc();
    return {
      id: 'q1',
      ref: 'Q-000012',
      version: 2,
      isCurrent: true,
      consignmentId: null,
      orderNo: null,
      fromQuickQuote: false,
      sourceQuoteId: null,
      client: { id: 'cl1', name: 'Apple Express', code: 'APX', taxExempt: false },
      serviceLevel: { id: 'sl1', name: 'Expedite' },
      additionalServiceIds: ['lg'],
      pickup: COMPLETE.pickup!,
      drop: COMPLETE.drop!,
      pickupAfter: '2026-12-08T14:00:00.000Z',
      deliverBefore: '2026-12-08T22:00:00.000Z',
      distance: { km: 31.5, metres: null, source: 'TYPED', note: 'Typed — Google was unavailable' },
      match: c.match,
      values: {
        base: { card: 80, final: 80, changed: false },
        freeKm: { card: 0, final: 0, changed: false },
        ratePerKm: { card: 2, final: 2.5, changed: true },
        freeWaitMinutes: { card: 50, final: 50, changed: false },
        waitRatePerMinute: { card: 0.75, final: 0.75, changed: false },
        levyPct: { card: 0, final: 0, changed: false },
      },
      afterHours: { suggested: false, included: true, inside: false, note: null },
      services: [
        { additionalServiceId: 'lg', name: 'Lift Gate', isAfterHours: false, cardPrice: 5, cardSource: 'CARD', price: 2, changed: true },
        { additionalServiceId: 'ah', name: 'After Hour Charge', isAfterHours: true, cardPrice: 45, cardSource: 'STANDARD', price: 45, changed: false },
      ],
      changes: [
        { field: 'ratePerKm', label: 'Price per km', from: '$2.00/km', to: '$2.50/km', reason: 'Long haul', automatic: false, impact: 16.95 },
        { field: 'service:lg', label: 'Lift Gate', from: '$5.00', to: '$2.00', reason: 'Loyal customer', automatic: false, impact: -3.39 },
        { field: 'afterHours', label: 'After Hour Charge', from: 'Does not apply', to: 'Applies', reason: 'Late dock', automatic: false, impact: 50.85 },
      ],
      taxPct: 13,
      currency: 'CAD',
      card: TOTALS,
      final: TOTALS,
      waitingTerms: c.waitingTerms,
      warnings: [],
      createdAt: '2026-12-07T15:00:00.000Z',
      createdBy: { id: 'u1', name: 'Ops One', email: 'ops@innovoxpress.com' },
      ...over,
    };
  };

  it('round-trips a matched quote into inputs + draft', () => {
    const { inputs, draft } = draftFromStoredQuote(stored());
    expect(inputs).toEqual({
      ...COMPLETE,
      pickupAfter: '2026-12-08T14:00:00.000Z',
      deliverBefore: '2026-12-08T22:00:00.000Z',
    });
    expect(draft).toEqual({
      afterHours: true,
      typedKm: 31.5,
      overrides: { ratePerKm: 2.5 },
      serviceOverrides: { lg: 2 },
      reasons: { ratePerKm: 'Long haul', 'service:lg': 'Loyal customer', afterHours: 'Late dock' },
      discountPct: 0,
    });
    const p = toCalculatePayload(inputs, draft);
    expect(p.overrides).toEqual({ ratePerKm: 2.5 });
    expect(p.serviceOverrides).toEqual([{ additionalServiceId: 'lg', price: 2 }]);
    expect(p.afterHours).toBe(true);
    expect(p.typedKm).toBe(31.5);
  });

  it('carries all six values of a NO_MATCH quote, and keeps its customer', () => {
    const s = stored({
      client: { id: 'cl2', name: 'Daraz', code: 'DRZ', taxExempt: false },
      match: { ...calc().match, status: 'NO_MATCH', reasonCode: 'NO_CARD', message: 'No matching rate card — Daraz has no rate card' },
      changes: [
        { field: 'base', label: 'Base price', from: null, to: '$60.00', reason: 'No matching rate card — Daraz has no rate card', automatic: true, impact: null },
      ],
    });
    const { inputs, draft } = draftFromStoredQuote(s);
    expect(inputs.clientId).toBe('cl2');
    expect(inputs.clientName).toBe('Daraz');
    expect(Object.keys(draft.overrides)).toHaveLength(6);
    expect(draft.reasons).toEqual({});
  });

  it('reopens a quote whose customer was deleted with no customer, so one must be picked', () => {
    const { inputs } = draftFromStoredQuote(
      stored({ client: { id: null, name: 'Gone Ltd', code: 'GON', taxExempt: false } }),
    );
    expect(inputs.clientId).toBeNull();
    expect(inputs.clientName).toBe('');
    expect(missingQuoteInputs(inputs)[0]).toBe('Customer');
  });

  it('seeds an After Hour choice that agreed with the suggestion as null, so new times follow the new suggestion', () => {
    const off = stored({ afterHours: { suggested: false, included: false, inside: false, note: null } });
    expect(draftFromStoredQuote(off).draft.afterHours).toBeNull();
    const on = stored({ afterHours: { suggested: true, included: true, inside: true, note: null } });
    expect(draftFromStoredQuote(on).draft.afterHours).toBeNull();
    const noTimes = stored({ afterHours: { suggested: null, included: false, inside: null, note: null } });
    expect(draftFromStoredQuote(noTimes).draft.afterHours).toBeNull();
    // A deviation the operator chose is kept explicit.
    const declined = stored({ afterHours: { suggested: true, included: false, inside: true, note: null } });
    expect(draftFromStoredQuote(declined).draft.afterHours).toBe(false);
  });
});

describe('formValuesFromInputs', () => {
  it('maps the customer and addresses, and leaves the windows alone when nothing was quoted', () => {
    const v = formValuesFromInputs(COMPLETE);
    expect(v.clientId).toBe('cl1');
    expect(v.merchant).toBe('Apple Express');
    expect(v.dest).toBe('1 Yonge St');
    expect(v.destLat).toBe(43.6426);
    expect(v.pickupAfter).toBeUndefined();
    // No customer: the order opens with none picked, and will not save until one is.
    const none = formValuesFromInputs({ ...COMPLETE, clientId: null, clientName: '' });
    expect(none.clientId).toBe('');
    expect(none.merchant).toBe('');
    expect(missingRequired(form(none))[0]).toBe('Customer');
  });

  it("picks the client's current name by id, so a client renamed since the quote opens under its new name", () => {
    const v = formValuesFromInputs(COMPLETE, [{ id: COMPLETE.clientId!, name: 'Apple Express Canada' }]);
    expect(v.clientId).toBe('cl1');
    expect(v.merchant).toBe('Apple Express Canada');
    // Not in the list (e.g. switched off): the quote's own name is kept.
    expect(formValuesFromInputs(COMPLETE, [{ id: 'other', name: 'Other' }]).merchant).toBe('Apple Express');
  });

  it('orders all four windows around a quoted pickup-after tomorrow 09:00 and deliver-by 17:00', () => {
    const day = fullStamp(new Date(Date.now() + 86_400_000).toISOString()).slice(0, 10);
    const v = formValuesFromInputs({
      ...COMPLETE,
      pickupAfter: toIsoOrUndefined(`${day} 9:00 AM`)!,
      deliverBefore: toIsoOrUndefined(`${day} 5:00 PM`)!,
    });
    expect(v.pickupAfter).toBe(`${day} 9:00 AM`);
    expect(v.deliverBefore).toBe(`${day} 5:00 PM`);
    const values = form({ ...v, requester: 'A', recipient: 'B' });
    expect(missingRequired(values).filter((m) => /precede/.test(m))).toEqual([]);
  });

  it('keeps the windows ordered when only one time was quoted', () => {
    const day = fullStamp(new Date(Date.now() + 2 * 86_400_000).toISOString()).slice(0, 10);
    const onlyPa = formValuesFromInputs({ ...COMPLETE, pickupAfter: toIsoOrUndefined(`${day} 7:00 PM`)! });
    expect(missingRequired(form({ ...onlyPa })).filter((m) => /precede/.test(m))).toEqual([]);
    const onlyDb = formValuesFromInputs({ ...COMPLETE, deliverBefore: new Date(Date.now() + 3_600_000).toISOString() });
    expect(missingRequired(form({ ...onlyDb })).filter((m) => /precede/.test(m))).toEqual([]);
  });
});

describe('small rules', () => {
  it('compares at each field precision', () => {
    expect(sameValue('ratePerKm', 2.00001, 2)).toBe(true);
    expect(sameValue('ratePerKm', 2.0001, 2)).toBe(false);
    expect(sameValue('base', null, null)).toBe(true);
    expect(sameValue('base', null, 0)).toBe(false);
  });

  it('keys pins to 6dp', () => {
    expect(pinsKey(COMPLETE)).toBe(pinsKey({ ...COMPLETE, pickup: { ...COMPLETE.pickup!, lat: 43.59310000001 } }));
    expect(pinsKey(COMPLETE)).not.toBe(pinsKey({ ...COMPLETE, pickup: { ...COMPLETE.pickup!, lat: 43.59311 } }));
  });

  it('formats like the server', () => {
    expect(money(-3.391)).toBe('-$3.39');
    expect(signedMoney(16.95)).toBe('+$16.95');
    expect(signedMoney(-0.001)).toBe('$0.00');
    expect(formatValue('ratePerKm', 2.5)).toBe('$2.50/km');
    expect(formatValue('waitRatePerMinute', 0.1234)).toBe('$0.1234/min');
    expect(formatValue('levyPct', 5)).toBe('5%');
    expect(formatValue('freeKm', 30)).toBe('30 km');
    expect(formatKm(22.4)).toBe('22.4 km');
    expect(who({ name: null, email: 'ops@innovoxpress.com' })).toBe('ops@innovoxpress.com');
  });
});
