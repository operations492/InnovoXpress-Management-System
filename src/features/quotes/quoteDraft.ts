/*
 * Quotes — the pure draft model. No React.
 *
 * A quote has two halves. The INPUTS are the job (customer, level, services,
 * pins, times) and belong to whoever owns the form — the order window or the
 * Quick quote's left column. The DRAFT is what the operator did to the price
 * (overrides, reasons, the After Hour choice, a typed distance) and belongs to
 * the quote editor. The server prices inputs + draft; this file turns both into
 * the request bodies and decides what still blocks a save.
 *
 * VALUE_FIELDS / PRECISION / VALUE_LABELS / sameValue mirror the backend's
 * quotes.rules.ts exactly, so "changed" means the same thing on both sides.
 */
import type {
  CalculateQuotePayload,
  QuoteAddressPayload,
  QuoteCalcDto,
  QuoteValueField,
  SaveOrderQuotePayload,
  SaveQuickQuotePayload,
  StoredQuoteDto,
} from '@/lib/api';
import { fullStamp, toIsoOrUndefined } from '@/domain/mappers';
import { defaultWindows, type TaskFormValues } from '@/domain/schemas';

export type ValueField = QuoteValueField;

export const VALUE_FIELDS: ValueField[] = [
  'base',
  'freeKm',
  'ratePerKm',
  'freeWaitMinutes',
  'waitRatePerMinute',
  'levyPct',
];

export const VALUE_LABELS: Record<ValueField, string> = {
  base: 'Base price',
  freeKm: 'Free km',
  ratePerKm: 'Price per km',
  freeWaitMinutes: 'Free waiting (min)',
  waitRatePerMinute: 'Waiting price per min',
  levyPct: 'Levy %',
};

export const PRECISION: Record<ValueField, number> = {
  base: 2,
  freeKm: 2,
  ratePerKm: 4,
  freeWaitMinutes: 0,
  waitRatePerMinute: 4,
  levyPct: 2,
};

/** The reason key for overriding the After Hour suggestion. */
export const AFTER_HOURS_KEY = 'afterHours';
/** The reason key for a discount on the quote's total; its change row's field is 'discountPct'. */
export const DISCOUNT_KEY = 'discount';
const DISCOUNT_FIELD = 'discountPct';
/** The reason key for one additional service's price. */
export const serviceKey = (additionalServiceId: string): string => `service:${additionalServiceId}`;

export function roundTo(n: number, dp: number): number {
  const f = 10 ** dp;
  return Math.round((n + Number.EPSILON) * f) / f;
}

/** Equal at the field's precision. Two nulls are equal; a null and a number are not. */
export function sameValue(f: ValueField, a: number | null, b: number | null): boolean {
  if (a === null || b === null) return a === b;
  const dp = PRECISION[f];
  return roundTo(a, dp) === roundTo(b, dp);
}

/** Money at 2dp — the service prices' precision. */
export const sameMoney = (a: number, b: number): boolean => roundTo(a, 2) === roundTo(b, 2);

/* ------------------------------------------------------------------ shapes */

export interface QuoteInputs {
  /**
   * The customer — required before anything is priced (there is no walk-in).
   * null only while none is picked yet; `missingQuoteInputs` then asks for one.
   */
  clientId: string | null;
  /** The customer's name, '' while none is picked. */
  clientName: string;
  serviceLevelId: string;
  additionalServiceIds: string[];
  /** null until pinned. */
  pickup: QuoteAddressPayload | null;
  /** null until pinned; postcode may be '' (→ "Drop postcode" missing). */
  drop: (QuoteAddressPayload & { postcode: string }) | null;
  pickupAfter: string | null;
  deliverBefore: string | null;
}

export interface QuoteDraft {
  /** null = take the server's suggestion. */
  afterHours: boolean | null;
  typedKm: number | null;
  overrides: Partial<Record<ValueField, number>>;
  /** additionalServiceId → price. */
  serviceOverrides: Record<string, number>;
  /** reason key (value field, `service:<id>`, `afterHours`, `discount`) → text. */
  reasons: Record<string, string>;
  /** % off this quote's total, after tax (0–100). The card side is never discounted. */
  discountPct: number;
}

export const EMPTY_DRAFT: QuoteDraft = {
  afterHours: null,
  typedKm: null,
  overrides: {},
  serviceOverrides: {},
  reasons: {},
  discountPct: 0,
};

export const EMPTY_INPUTS: QuoteInputs = {
  clientId: null,
  clientName: '',
  serviceLevelId: '',
  additionalServiceIds: [],
  pickup: null,
  drop: null,
  pickupAfter: null,
  deliverBefore: null,
};

/** What Quick quote hands the new-order window. */
export interface QuoteHandoff {
  initialValues: Partial<TaskFormValues>;
  draft: QuoteDraft;
  sourceQuoteId: string | null;
  quoteRef: string | null;
  quotedTotal: number;
}

/* ------------------------------------------------------------ from the form */

export function quoteInputsFromForm(
  values: TaskFormValues,
  clients: { id: string; name: string }[],
): QuoteInputs {
  // The form holds the customer's id itself; the name prefers the reference
  // list (current) over the one the form was opened with.
  const clientId = values.clientId.trim() || null;
  const clientName = clientId ? (clients.find((c) => c.id === clientId)?.name ?? values.merchant) : '';

  const pinned = (lat: number | null, lng: number | null): lat is number =>
    typeof lat === 'number' && typeof lng === 'number';

  const pickup: QuoteAddressPayload | null = pinned(values.dispatchLat, values.dispatchLng)
    ? {
        line1: values.dispatchAddress.trim(),
        city: values.dispatchCity.trim(),
        province: values.dispatchProvince.trim() || null,
        postcode: values.dispatchPostcode.trim() || null,
        lat: values.dispatchLat,
        lng: values.dispatchLng as number,
      }
    : null;

  const drop: (QuoteAddressPayload & { postcode: string }) | null = pinned(values.destLat, values.destLng)
    ? {
        line1: values.dest.trim(),
        city: values.destCity.trim(),
        province: values.destProvince.trim() || null,
        postcode: values.destPostcode.trim(),
        lat: values.destLat,
        lng: values.destLng as number,
      }
    : null;

  return {
    clientId,
    clientName,
    serviceLevelId: values.serviceLevelId,
    additionalServiceIds: [...values.additionalServices],
    pickup,
    drop,
    pickupAfter: toIsoOrUndefined(values.pickupAfter) ?? null,
    deliverBefore: toIsoOrUndefined(values.deliverBefore) ?? null,
  };
}

/** What still stops the job being priced, in the order the operator should fix it. */
export function missingQuoteInputs(i: QuoteInputs): string[] {
  const out: string[] = [];
  // First: every quote is for a real customer, as every order is.
  if (!i.clientId) out.push('Customer');
  if (!i.serviceLevelId) out.push('Service level');
  if (!i.pickup) out.push('Pickup address (map pin)');
  if (!i.drop) out.push('Drop address (map pin)');
  if (i.drop && !i.drop.postcode.trim()) out.push('Drop postcode');
  return out;
}

/* ---------------------------------------------------------- request bodies */

/** Only the six keys the strict API schema accepts — never any other key a caller passed. */
function address(a: QuoteAddressPayload): QuoteAddressPayload {
  return { line1: a.line1, city: a.city, province: a.province, postcode: a.postcode, lat: a.lat, lng: a.lng };
}

/** Overrides in VALUE_FIELDS order (a stable key), at each field's precision. */
function cleanOverrides(o: QuoteDraft['overrides']): Partial<Record<ValueField, number>> {
  const out: Partial<Record<ValueField, number>> = {};
  for (const f of VALUE_FIELDS) {
    const v = o[f];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[f] = roundTo(v, PRECISION[f]);
  }
  return out;
}

function cleanServiceOverrides(
  o: QuoteDraft['serviceOverrides'],
  keep: (id: string) => boolean,
): { additionalServiceId: string; price: number }[] {
  return Object.keys(o)
    .filter((id) => keep(id) && Number.isFinite(o[id]) && o[id] >= 0)
    .sort()
    .map((id) => ({ additionalServiceId: id, price: roundTo(o[id], 2) }));
}

const positiveKm = (km: number | null): number | null =>
  km !== null && Number.isFinite(km) && km > 0 ? km : null;

/**
 * The discount at 2dp, capped at 100 — sent only when there is one, so an
 * absent key means no discount and an undiscounted quote's body is unchanged.
 */
function discountOf(d: QuoteDraft): { discountPct?: number } {
  const raw = d.discountPct;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return {};
  const pct = roundTo(Math.min(raw, 100), 2);
  return pct > 0 ? { discountPct: pct } : {};
}

/** The typed reasons the save needs — only the keys the calculation asked for. */
function reasonsFor(calc: QuoteCalcDto, d: QuoteDraft): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of calc.needsReason) {
    const text = (d.reasons[r.key] ?? '').trim();
    if (text) out[r.key] = text;
  }
  return out;
}

/**
 * The calculate body. Service overrides for services no longer on the job are
 * dropped; `afterHoursServiceId` (from the last calculation) is kept even
 * though it is never in `additionalServiceIds` unless the order ticks it.
 * Throws when an input is missing — callers check `missingQuoteInputs` first.
 */
export function toCalculatePayload(
  i: QuoteInputs,
  d: QuoteDraft,
  afterHoursServiceId: string | null = null,
): CalculateQuotePayload {
  const missing = missingQuoteInputs(i);
  if (missing.length || !i.clientId || !i.pickup || !i.drop) {
    throw new Error(`The quote cannot be priced yet: ${missing.join(', ')}`);
  }
  const ids = new Set(i.additionalServiceIds);
  return {
    clientId: i.clientId,
    serviceLevelId: i.serviceLevelId,
    additionalServiceIds: [...i.additionalServiceIds],
    pickup: address(i.pickup),
    drop: { ...address(i.drop), postcode: i.drop.postcode.trim() },
    pickupAfter: i.pickupAfter,
    deliverBefore: i.deliverBefore,
    afterHours: d.afterHours,
    typedKm: positiveKm(d.typedKm),
    overrides: cleanOverrides(d.overrides),
    serviceOverrides: cleanServiceOverrides(
      d.serviceOverrides,
      (id) => ids.has(id) || (afterHoursServiceId !== null && id === afterHoursServiceId),
    ),
    ...discountOf(d),
  };
}

/** The order-quote save body. The server re-prices the SAVED order with this draft. */
export function toSaveOrderPayload(
  d: QuoteDraft,
  calc: QuoteCalcDto,
  o: { fromQuickQuote: boolean; sourceQuoteId: string | null },
): SaveOrderQuotePayload {
  const priced = new Set(calc.services.map((s) => s.additionalServiceId).filter((x): x is string => !!x));
  return {
    afterHours: calc.afterHours.included,
    typedKm: positiveKm(d.typedKm),
    overrides: cleanOverrides(d.overrides),
    serviceOverrides: cleanServiceOverrides(d.serviceOverrides, (id) => priced.has(id)),
    ...discountOf(d),
    reasons: reasonsFor(calc, d),
    calcHash: calc.calcHash,
    fromQuickQuote: o.fromQuickQuote,
    sourceQuoteId: o.sourceQuoteId,
  };
}

/** The quick-quote save body; `ref` makes it the next version of that quote. */
export function toSaveQuickPayload(
  i: QuoteInputs,
  d: QuoteDraft,
  calc: QuoteCalcDto,
  ref: string | null,
): SaveQuickQuotePayload {
  return {
    ...toCalculatePayload(i, d, calc.afterHours.serviceId),
    reasons: reasonsFor(calc, d),
    calcHash: calc.calcHash,
    ...(ref ? { ref } : {}),
  };
}

/** Identity of a calculation — when it moves, the price on screen is stale. */
export function calcKey(i: QuoteInputs, d: QuoteDraft, afterHoursServiceId: string | null = null): string {
  return JSON.stringify(toCalculatePayload(i, d, afterHoursServiceId));
}

/** Both pins to 6dp — a typed distance belongs to one pair of pins. */
export function pinsKey(i: QuoteInputs): string {
  const p = (a: { lat: number; lng: number } | null) => (a ? `${a.lat.toFixed(6)},${a.lng.toFixed(6)}` : '-');
  return `${p(i.pickup)}|${p(i.drop)}`;
}

/** Everything that stops a save, in the order the operator should deal with it. */
export function saveBlockers(
  calc: QuoteCalcDto | null,
  d: QuoteDraft,
  stale: boolean,
  missing: string[],
): string[] {
  const out = [...missing];
  if (stale || !calc) out.push('Recalculate the quote');
  if (calc) {
    out.push(...calc.blockers);
    for (const r of calc.needsReason) {
      if ((d.reasons[r.key] ?? '').trim().length < 3) out.push(`Reason for ${r.label}`);
    }
  }
  return out;
}

/* ------------------------------------------------------ from a stored quote */

export function draftFromStoredQuote(q: StoredQuoteDto): { inputs: QuoteInputs; draft: QuoteDraft } {
  // A customer deleted since the quote was saved leaves only its snapshot (id
  // null): the quote reopens with no customer, and a real one must be picked.
  const inputs: QuoteInputs = {
    clientId: q.client.id,
    clientName: q.client.id ? q.client.name : '',
    serviceLevelId: q.serviceLevel.id ?? '',
    additionalServiceIds: [...q.additionalServiceIds],
    pickup: address(q.pickup),
    drop: { ...address(q.drop), postcode: q.drop.postcode ?? '' },
    pickupAfter: q.pickupAfter,
    deliverBefore: q.deliverBefore,
  };

  const noMatch = q.match.status === 'NO_MATCH';
  const overrides: Partial<Record<ValueField, number>> = {};
  for (const f of VALUE_FIELDS) {
    if (noMatch || q.values[f].changed) overrides[f] = q.values[f].final;
  }
  const serviceOverrides: Record<string, number> = {};
  for (const s of q.services) {
    if (s.changed && s.additionalServiceId) serviceOverrides[s.additionalServiceId] = s.price;
  }
  const reasons: Record<string, string> = {};
  for (const c of q.changes) {
    if (c.automatic) continue;
    // The discount's change row is field 'discountPct'; its reason key is 'discount'.
    reasons[c.field === DISCOUNT_FIELD ? DISCOUNT_KEY : c.field] = c.reason;
  }

  return {
    inputs,
    draft: {
      // Only a choice that went against the suggestion is the operator's; one that
      // agreed is seeded as null, so a later time change follows the new suggestion.
      afterHours: q.afterHours.included === (q.afterHours.suggested ?? false) ? null : q.afterHours.included,
      typedKm: q.distance.source === 'TYPED' ? q.distance.km : null,
      overrides,
      serviceOverrides,
      reasons,
      discountPct: q.final.discountPct ?? 0,
    },
  };
}

/* ------------------------------------------------------------- to the form */

/**
 * The order-form values a quote implies. All four time windows are derived
 * together so a quoted time never opens the order with an ordering blocker:
 * pickupAfter ≤ pickupBefore ≤ deliverBefore and pickupAfter ≤ deliverAfter ≤
 * deliverBefore. With no quoted time at all the windows are left out and the
 * form keeps its own defaults.
 *
 * The order form holds the customer's id, which seeds its picker. The name
 * comes from `clients` (the current reference list) by id where it can, because
 * a reopened quote carries the name it was saved with.
 */
export function formValuesFromInputs(
  i: QuoteInputs,
  clients: readonly { id: string; name: string }[] = [],
): Partial<TaskFormValues> {
  const p = i.pickup;
  const d = i.drop;
  const out: Partial<TaskFormValues> = {
    clientId: i.clientId ?? '',
    merchant: i.clientId ? (clients.find((c) => c.id === i.clientId)?.name ?? i.clientName) : '',
    serviceLevelId: i.serviceLevelId,
    additionalServices: [...i.additionalServiceIds],
    dispatchAddress: p?.line1 ?? '',
    dispatchCity: p?.city ?? '',
    dispatchProvince: p?.province ?? '',
    dispatchPostcode: p?.postcode ?? '',
    dispatchLat: p?.lat ?? null,
    dispatchLng: p?.lng ?? null,
    dest: d?.line1 ?? '',
    destCity: d?.city ?? '',
    destProvince: d?.province ?? '',
    destPostcode: d?.postcode ?? '',
    destLat: d?.lat ?? null,
    destLng: d?.lng ?? null,
  };

  if (!i.pickupAfter && !i.deliverBefore) return out;

  const w = defaultWindows();
  const ms = (stamp: string): number => new Date(toIsoOrUndefined(stamp) ?? stamp).getTime();
  const dPa = ms(w.pickupAfter);
  const dPb = ms(w.pickupBefore);
  const dDa = ms(w.deliverAfter);
  const dDb = ms(w.deliverBefore);

  let pa = i.pickupAfter ? new Date(i.pickupAfter).getTime() : dPa;
  const db = i.deliverBefore ? new Date(i.deliverBefore).getTime() : Math.max(dDb, pa + (dDb - dPa));
  if (!i.pickupAfter && i.deliverBefore) pa = Math.min(pa, db);
  const pb = Math.max(pa, Math.min(dPb, db));
  const da = Math.max(pa, Math.min(dDa, db));

  const stamp = (t: number) => fullStamp(new Date(t).toISOString());
  out.pickupAfter = stamp(pa);
  out.pickupBefore = stamp(pb);
  out.deliverAfter = stamp(da);
  out.deliverBefore = stamp(db);
  return out;
}
