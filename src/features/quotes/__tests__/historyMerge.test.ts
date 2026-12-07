import { describe, expect, it } from 'vitest';
import { shortStamp } from '@/domain/mappers';
import type { HistoryEvent } from '@/domain/types';
import type { PriceLogDto } from '@/lib/api';
import { mergeHistory } from '../historyMerge';

function ev(text: string, at?: string): HistoryEvent {
  return { icon: 'truck', text, time: at ? shortStamp(at) : '', who: 'Dispatcher', ...(at ? { at } : {}) };
}

function log(id: string, at: string, actor: Partial<PriceLogDto['actor']> = {}, message = `log ${id}`): PriceLogDto {
  return {
    id,
    at,
    event: 'QUOTE_SAVED',
    actor: { id: null, name: null, email: null, ...actor },
    quoteId: 'q1',
    quoteRef: 'Q-000001',
    quoteVersion: 1,
    consignmentId: 'c1',
    orderNo: 'APX-20261207-0001',
    invoiceId: null,
    invoiceNumber: null,
    invoiceLineId: null,
    clientName: 'Apple Express',
    field: null,
    label: null,
    from: null,
    to: null,
    reason: null,
    amount: null,
    message,
  };
}

describe('mergeHistory', () => {
  it('interleaves price-log rows with events, newest first', () => {
    const events = [ev('Delivered', '2026-12-07T16:00:00.000Z'), ev('Assigned', '2026-12-07T10:00:00.000Z')];
    const rows = [log('a', '2026-12-07T12:00:00.000Z'), log('b', '2026-12-07T09:00:00.000Z')];

    expect(mergeHistory(events, rows).map((h) => h.text)).toEqual(['Delivered', 'log a', 'Assigned', 'log b']);
  });

  it('maps a log row to a note entry with the server message, stamp and actor', () => {
    const at = '2026-12-07T14:30:00.000Z';
    const [named] = mergeHistory([], [log('a', at, { name: 'Sara Khan', email: 'sara@innovoxpress.com' }, 'Quote Q-000001 v1 saved · $163.85')]);
    expect(named).toEqual({ icon: 'note', text: 'Quote Q-000001 v1 saved · $163.85', time: shortStamp(at), who: 'Sara Khan', at });

    expect(mergeHistory([], [log('b', at, { email: 'ops@innovoxpress.com' })])[0].who).toBe('ops@innovoxpress.com');
    expect(mergeHistory([], [log('c', at)])[0].who).toBe('System');
  });

  it('keeps undated events in their order, after every dated one', () => {
    const events = [ev('Undated one'), ev('Dated', '2026-12-07T10:00:00.000Z'), ev('Undated two')];
    const rows = [log('a', '2026-12-07T08:00:00.000Z')];

    expect(mergeHistory(events, rows).map((h) => h.text)).toEqual(['Dated', 'log a', 'Undated one', 'Undated two']);
  });

  it('keeps input order on a tie, and leaves events alone with no log', () => {
    const at = '2026-12-07T10:00:00.000Z';
    expect(mergeHistory([ev('Event', at)], [log('a', at)]).map((h) => h.text)).toEqual(['Event', 'log a']);

    const events = [ev('Newer', '2026-12-07T11:00:00.000Z'), ev('Older', at)];
    expect(mergeHistory(events, [])).toEqual(events);
  });
});
