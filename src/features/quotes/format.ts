/*
 * Quotes — display helpers. Pure, no React.
 *
 * `formatValue` is the console twin of the backend's quotes.rules.ts
 * formatValue: the same text for the same number, so a value reads the same in
 * the editor, the saved view and the price log the server writes.
 */
import type { QuoteValueField } from '@/lib/api';
import { shortStamp } from '@/domain/mappers';

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/** `$12.50`; negative → `-$12.50`. */
export function money(n: number): string {
  const v = round2(n);
  return v < 0 ? `-$${Math.abs(v).toFixed(2)}` : `$${v.toFixed(2)}`;
}

/** `+$12.50` / `-$12.50` / `$0.00`. */
export function signedMoney(n: number): string {
  const v = round2(n);
  if (v === 0) return '$0.00';
  return v > 0 ? `+$${v.toFixed(2)}` : `-$${Math.abs(v).toFixed(2)}`;
}

const plain = (n: number): string => String(Number(n.toFixed(2)));
/** A per-unit rate: 2dp unless more are needed (up to 4). */
const rate = (n: number): string => (Math.round((n + Number.EPSILON) * 1e4) / 1e4).toFixed(4).replace(/0{1,2}$/, '');

/** The §1 display column: `$80.00`, `30 km`, `$2.50/km`, `50 min`, `$0.75/min`, `5%`. */
export function formatValue(field: QuoteValueField | 'service', v: number): string {
  switch (field) {
    case 'base':
    case 'service':
      return `$${v.toFixed(2)}`;
    case 'freeKm':
      return `${plain(v)} km`;
    case 'ratePerKm':
      return `$${rate(v)}/km`;
    case 'freeWaitMinutes':
      return `${Math.round(v)} min`;
    case 'waitRatePerMinute':
      return `$${rate(v)}/min`;
    case 'levyPct':
      return `${plain(v)}%`;
  }
}

/** `22.4 km`. */
export function formatKm(km: number): string {
  return `${Number(km.toFixed(2))} km`;
}

/** `Jun 26 11:15 AM`, in the business time zone. */
export function when(iso: string): string {
  return shortStamp(iso);
}

/** A person as the console shows them: name, else email. */
export function who(a: { name: string | null; email: string | null }): string {
  return a.name?.trim() || a.email?.trim() || '—';
}
