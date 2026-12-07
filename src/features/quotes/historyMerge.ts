/*
 * Task History is two timelines told as one: the order's own tracking events
 * and its price log (quote saves, changed values, invoice price switches).
 * Pure — no React — so the ordering rule is tested on its own.
 */
import { shortStamp } from '@/domain/mappers';
import type { HistoryEvent } from '@/domain/types';
import type { PriceLogDto } from '@/lib/api';

/** One price-log row as a history entry. The server writes the message. */
export function priceLogEvent(r: PriceLogDto): HistoryEvent {
  return {
    icon: 'note',
    text: r.message,
    time: shortStamp(r.at),
    who: r.actor.name ?? r.actor.email ?? 'System',
    at: r.at,
  };
}

function momentOf(e: HistoryEvent): number | null {
  if (!e.at) return null;
  const t = new Date(e.at).getTime();
  return Number.isNaN(t) ? null : t;
}

/**
 * Newest first. Entries without a usable `at` keep their relative order and
 * sit after every dated one; ties keep their input order (events before log).
 */
export function mergeHistory(events: HistoryEvent[], log: PriceLogDto[]): HistoryEvent[] {
  const all = [...events, ...log.map(priceLogEvent)].map((e, i) => ({ e, i, t: momentOf(e) }));
  all.sort((a, b) => {
    if (a.t === null && b.t === null) return a.i - b.i;
    if (a.t === null) return 1;
    if (b.t === null) return -1;
    return b.t - a.t || a.i - b.i;
  });
  return all.map((x) => x.e);
}
