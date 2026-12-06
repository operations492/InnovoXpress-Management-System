/**
 * The five numbers of one zone price, as the form holds them.
 *
 * Framework-free on purpose: every rule about what counts as "changed" or
 * "valid" lives here, so the editor's behaviour can be reasoned about (and
 * tested) without rendering anything.
 *
 * Values are kept as the raw strings the operator typed. Normalising while they
 * type ("12." → "12") would fight the cursor; normalising happens once, on save.
 */
import type { RouteRateDto } from '@/lib/api';

export type RateFieldKey =
  | 'baseRate'
  | 'freeKm'
  | 'ratePerKm'
  | 'freeWaitMinutes'
  | 'waitRatePerMinute';

export type RateValues = Record<RateFieldKey, string>;

export interface RateField {
  key: RateFieldKey;
  label: string;
  unit: string;
  hint: string;
}

export const RATE_FIELDS: readonly RateField[] = [
  { key: 'baseRate', label: 'Base price', unit: '$', hint: 'Charged on every job to this zone' },
  { key: 'freeKm', label: 'Free distance', unit: 'km', hint: 'Covered by the base price' },
  { key: 'ratePerKm', label: 'Price per km', unit: '$/km', hint: 'Charged beyond the free distance' },
  { key: 'freeWaitMinutes', label: 'Free waiting', unit: 'min', hint: 'Once per job, not per stop' },
  {
    key: 'waitRatePerMinute',
    label: 'Price per waiting minute',
    unit: '$/min',
    hint: 'Charged beyond the free waiting',
  },
];

/** An unpriced zone: empty boxes, never zeros that look like a saved price. */
export const BLANK_RATE: RateValues = {
  baseRate: '',
  freeKm: '',
  ratePerKm: '',
  freeWaitMinutes: '',
  waitRatePerMinute: '',
};

/** What the form shows for a cell with no unsaved edits. */
export function valuesOf(rate: RouteRateDto | null): RateValues {
  if (!rate) return BLANK_RATE;
  return {
    baseRate: String(rate.baseRate),
    freeKm: String(rate.freeKm),
    ratePerKm: String(rate.ratePerKm),
    freeWaitMinutes: String(rate.freeWaitMinutes),
    waitRatePerMinute: String(rate.waitRatePerMinute),
  };
}

export function sameValues(a: RateValues, b: RateValues): boolean {
  return RATE_FIELDS.every((f) => a[f.key] === b[f.key]);
}

/**
 * Why these values cannot be saved, or null. A base price is required so a
 * price is never created by accident; every other blank box is saved as 0.
 */
export function rateProblem(v: RateValues): string | null {
  if (v.baseRate.trim() === '') return 'Enter a base price (0 is allowed).';
  for (const f of RATE_FIELDS) {
    const t = v[f.key].trim();
    if (t === '') continue;
    const n = Number(t);
    if (!Number.isFinite(n) || n < 0) return `${f.label} must be a number, 0 or more.`;
  }
  return null;
}

export function toNumbers(v: RateValues): Record<RateFieldKey, number> {
  const n = (t: string) => (t.trim() === '' ? 0 : Number(t));
  return {
    baseRate: n(v.baseRate),
    freeKm: n(v.freeKm),
    ratePerKm: n(v.ratePerKm),
    freeWaitMinutes: n(v.freeWaitMinutes),
    waitRatePerMinute: n(v.waitRatePerMinute),
  };
}

/** Insert or replace one rate in a card's list, matching by id or by cell. */
export function upsertRate(rates: RouteRateDto[], rate: RouteRateDto): RouteRateDto[] {
  const at = rates.findIndex(
    (r) =>
      r.id === rate.id ||
      (r.serviceLevel.id === rate.serviceLevel.id && r.toZone.id === rate.toZone.id),
  );
  if (at === -1) return [...rates, rate];
  const next = rates.slice();
  next[at] = rate;
  return next;
}

const CAD = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' });

export const money = (n: number): string => CAD.format(n);

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : 'Something went wrong. Please try again.';
}
