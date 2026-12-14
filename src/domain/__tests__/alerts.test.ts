import { describe, it, expect, beforeAll } from 'vitest';
import { setBusinessTimeZone } from '../businessTime';
import {
  alertActions,
  alertHistoryEvents,
  alertSentence,
  durationText,
  normalizeAlerts,
  popKey,
  resolutionText,
  wantsAttention,
  type AlertDto,
} from '../alerts';

beforeAll(() => setBusinessTimeZone('America/Toronto'));

// 15:00 UTC = 10:00 AM in Toronto (EST).
const NOW = Date.parse('2026-12-12T15:00:00.000Z');
const iso = (min: number) => new Date(NOW + min * 60_000).toISOString();

function alert(p: Partial<AlertDto> = {}): AlertDto {
  return {
    id: 'a1',
    rule: 'NEEDS_DRIVER',
    severity: 'WARNING',
    status: 'OPEN',
    openedAt: iso(-1),
    notifiedAt: iso(-1),
    snoozedUntil: null,
    claimedBy: null,
    claimedAt: null,
    resolvedAt: null,
    resolution: null,
    resolutionNote: null,
    resolvedBy: null,
    lateMinutes: null,
    order: {
      id: 'c1',
      orderNo: 'DRZ-20261212-0012',
      status: 'UNASSIGNED',
      clientName: 'Daraz',
      pickupAfter: iso(58),
      pickupBefore: iso(88),
      deliverBefore: iso(240),
    },
    orders: [],
    driver: { id: 'd1', name: 'Usman Ali', userId: 'u1' },
    facts: { silenceSince: null, lastPositionAt: null },
    ...p,
  };
}

describe('alert wording', () => {
  it('says when the pickup opens for an order with no driver', () => {
    expect(alertSentence(alert(), NOW)).toMatch(/^No driver yet\. Pickup opens at 10:58\sAM \(in 58 min\)\.$/u);
  });

  it('counts a silent driver in whole minutes', () => {
    const a = alert({ rule: 'DRIVER_SILENT', facts: { silenceSince: iso(-12), lastPositionAt: iso(-12) } });
    expect(alertSentence(a, NOW)).toBe('Usman Ali has sent no location for 12 min while carrying a job.');
  });

  it('writes long durations in hours', () => {
    expect(durationText(65)).toBe('1 h 5 min');
    expect(durationText(120)).toBe('2 h');
  });

  it('describes how an alert ended', () => {
    expect(resolutionText(alert({ rule: 'LATE_PICKUP', lateMinutes: 9 }))).toBe('Picked up 9 min late');
    expect(
      resolutionText(
        alert({ resolution: 'DISMISSED', resolvedBy: { id: 'u2', name: 'Sara' }, resolutionNote: 'customer moved it' }),
      ),
    ).toBe('Dismissed by Sara: “customer moved it”');
  });
});

describe('alert buttons', () => {
  it('match the Phase 1 sets exactly', () => {
    expect(alertActions('NEEDS_DRIVER')).toEqual(['assign', 'claim', 'snooze']);
    expect(alertActions('NOT_STARTED')).toEqual(['reassign', 'chat', 'claim', 'liveLocation', 'snooze']);
    expect(alertActions('LATE_PICKUP')).toEqual(['chat', 'claim', 'snooze', 'liveLocation']);
    expect(alertActions('LATE_DELIVERY')).toEqual(['chat', 'claim', 'snooze', 'liveLocation']);
    expect(alertActions('DRIVER_SILENT')).toEqual(['chat', 'liveLocation', 'claim']);
  });
});

describe('alert state helpers', () => {
  it('reads anything unexpected as an empty payload', () => {
    expect(normalizeAlerts({ data: [], meta: {} })).toEqual({ open: [], resolvedToday: [], meta: null });
    expect(normalizeAlerts(undefined)).toEqual({ open: [], resolvedToday: [], meta: null });
  });

  it('pops again when the alert is re-announced', () => {
    expect(popKey(alert())).not.toBe(popKey(alert({ notifiedAt: iso(0) })));
  });

  it('only open, unclaimed alerts ask for attention', () => {
    expect(wantsAttention(alert())).toBe(true);
    expect(wantsAttention(alert({ status: 'CLAIMED', claimedBy: { id: 'u2', name: 'Sara' } }))).toBe(false);
    expect(wantsAttention(alert({ status: 'SNOOZED' }))).toBe(false);
  });

  it('turns alert events into Task History rows', () => {
    const [row] = alertHistoryEvents([
      {
        id: 'e1',
        kind: 'DISMISSED',
        at: iso(0),
        actorName: 'Sara',
        note: 'customer confirmed',
        rule: 'LATE_PICKUP',
        severity: 'CRITICAL',
        lateMinutes: null,
        resolution: null,
      },
    ]);
    expect(row.text).toBe('Alert dismissed: Late for pickup — “customer confirmed”');
    expect(row.who).toBe('Sara');
    expect(row.at).toBe(iso(0));
  });
});
