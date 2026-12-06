/**
 * The after-hours form rules shared by the Additional Services dialog and the
 * rate card's own after-hours dialog. Times are the AFTER-HOURS range itself,
 * so an overnight range (22:00–08:00) must be accepted.
 */
import { describe, expect, it } from 'vitest';
import type { AfterHoursDto } from '@/lib/api';
import { EMPTY_HOURS, describeHours, hasHours, hoursProblem } from './ServiceHoursModal';

const h = (patch: Partial<AfterHoursDto>): AfterHoursDto => ({ ...EMPTY_HOURS, ...patch });

describe('hoursProblem', () => {
  it('accepts a range that runs past midnight', () => {
    expect(hoursProblem(h({ weekdayFrom: '22:00', weekdayTo: '08:00' }))).toBeNull();
  });

  it('accepts the weekend all day with no weekend range', () => {
    expect(hoursProblem(h({ weekdayFrom: '22:00', weekdayTo: '08:00', weekendAllDay: true }))).toBeNull();
  });

  it('accepts nothing set at all', () => {
    expect(hoursProblem(EMPTY_HOURS)).toBeNull();
  });

  it('refuses half a range', () => {
    expect(hoursProblem(h({ weekdayFrom: '22:00' }))).toMatch(/both/i);
    expect(hoursProblem(h({ weekendTo: '09:00' }))).toMatch(/both/i);
  });

  it('refuses a range that starts and ends at the same time', () => {
    expect(hoursProblem(h({ weekdayFrom: '08:00', weekdayTo: '08:00' }))).not.toBeNull();
  });

  it('refuses all weekend together with a weekend range', () => {
    expect(
      hoursProblem(h({ weekendAllDay: true, weekendFrom: '18:00', weekendTo: '09:00' })),
    ).not.toBeNull();
  });
});

describe('describeHours / hasHours', () => {
  it('reads the way the owner set it', () => {
    const v = h({ weekdayFrom: '22:00', weekdayTo: '08:00', weekendAllDay: true });
    expect(describeHours(v)).toBe('Mon–Fri 22:00–08:00 · Sat–Sun all day');
    expect(hasHours(v)).toBe(true);
  });

  it('counts the all-day weekend alone as set', () => {
    expect(hasHours(h({ weekendAllDay: true }))).toBe(true);
    expect(hasHours(EMPTY_HOURS)).toBe(false);
  });
});
