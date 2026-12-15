/*
 * Task History is several timelines told as one: the order's own tracking
 * events, its price log (quote saves, changed values, invoice price switches)
 * and its Ops Log (internal notes and what was done about them).
 * Pure — no React — so the ordering rule is tested on its own.
 */
import { shortStamp } from '@/domain/mappers';
import type { HistoryEvent } from '@/domain/types';
import type { OpsNoteDto, PriceLogDto } from '@/lib/api';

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

/*
  Kept here rather than imported from the Ops Log feature so this module stays
  a leaf: the panel's labels and these must say the same words, though.
*/
const OPS_KIND_LABEL: Record<string, string> = {
  NOTE: 'Note',
  CUSTOMER: 'Customer contact',
  EXCEPTION: 'Exception',
  CANCELLATION: 'Cancellation',
};

/** Up to 120 characters of a note on one line — the history row is a summary. */
function excerpt(text: string, max = 120): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max).trimEnd()}…` : flat;
}

/**
 * The Ops Log as history entries: one per note, plus one for each close-out
 * (marked done, cancellation withdrawn = reinstated, retracted). A retracted
 * note keeps its original entry — history shows what was said and that it was
 * taken back, never a rewritten past.
 */
export function opsLogHistoryEvents(notes: OpsNoteDto[]): HistoryEvent[] {
  const out: HistoryEvent[] = [];
  for (const n of notes) {
    const kind = OPS_KIND_LABEL[n.kind] ?? n.kind;
    out.push({
      icon: 'note',
      text: `Ops Log · ${kind}: ${excerpt(n.body)}`,
      time: shortStamp(n.createdAt),
      who: n.author.name,
      at: n.createdAt,
    });
    if (n.resolved) {
      out.push({
        icon: 'check',
        text: `Ops Log · ${kind} marked done: ${excerpt(n.resolved.resolution)}`,
        time: shortStamp(n.resolved.at),
        who: n.resolved.byName,
        at: n.resolved.at,
      });
    }
    if (n.withdrawn) {
      out.push({
        icon: 'refresh',
        text: `Ops Log · Reinstated (cancellation withdrawn): ${excerpt(n.withdrawn.reason)}`,
        time: shortStamp(n.withdrawn.at),
        who: n.withdrawn.byName,
        at: n.withdrawn.at,
      });
    }
    if (n.retracted) {
      out.push({
        icon: 'note',
        text: `Ops Log · ${kind} retracted: ${excerpt(n.retracted.reason)}`,
        time: shortStamp(n.retracted.at),
        who: n.retracted.byName,
        at: n.retracted.at,
      });
    }
  }
  return out;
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
