/**
 * The live driver dot.
 *
 * Two faults froze it until a full reload, and each test below pins one:
 *
 * 1. The trigger sends `recordedAt` from a `timestamp without time zone`
 *    column, with no offset. A browser east of Greenwich read it as local time,
 *    so every live fix looked hours older than the REST copy and was dropped.
 * 2. TanStack restarts `refetchInterval` on every cache write, so a steady
 *    stream of pushes starved the 30s floor poll and it never ran.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { api } from '@/lib/api';
import { emitChatBroadcast } from '@/test/setup';
import { DRIVER_POSITIONS_KEY, useDriverPositions } from './useDriverPositions';

const T0 = Date.parse('2026-12-06T16:00:00.000Z');
const EVENT = 'driver.position';

interface Row {
  driverId: string;
  name: string;
  lat: number;
  lng: number;
  accuracyM: number | null;
  speedMps: number | null;
  headingDeg: number | null;
  recordedAt: string;
}

/** A fix as the REST endpoint returns it: `recordedAt` ends in "Z". */
function restRow(lat: number, at: number): Row {
  return {
    driverId: 'd1',
    name: 'Test Driver',
    lat,
    lng: -79.6,
    accuracyM: 5,
    speedMps: 10,
    headingDeg: 90,
    recordedAt: new Date(at).toISOString(),
  };
}

/** A fix as the trigger broadcasts it: same instant, but no offset. */
function pushed(lat: number, at: number) {
  const row = restRow(lat, at);
  return { ...row, colorIndex: 0, recordedAt: row.recordedAt.slice(0, -1) };
}

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  const hook = renderHook(() => useDriverPositions(true), { wrapper });
  const rows = () => qc.getQueryData<Row[]>(DRIVER_POSITIONS_KEY) ?? [];
  return { qc, hook, rows };
}

beforeEach(() => {
  // East of Greenwich is where the offset-less timestamp went wrong. Node
  // re-reads TZ when it is assigned, so this changes how Date.parse reads
  // an offset-less date-time for the rest of the test.
  vi.stubEnv('TZ', 'Europe/Istanbul');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useDriverPositions', () => {
  it('applies a live fix whose timestamp has no offset (browser east of UTC)', async () => {
    vi.spyOn(api, 'driverLatest').mockResolvedValue({ data: [restRow(43.59, T0)] } as never);
    const { hook, rows } = setup();
    await waitFor(() => expect(rows()).toHaveLength(1));

    act(() => emitChatBroadcast(EVENT, pushed(43.6, T0 + 5_000)));

    expect(rows()[0].lat).toBe(43.6);
    // Stored normalised, so "Last seen" and the stale check read it correctly.
    expect(rows()[0].recordedAt).toBe(new Date(T0 + 5_000).toISOString());
    hook.unmount();
  });

  it('drops an older fix without writing to the cache at all', async () => {
    vi.spyOn(api, 'driverLatest').mockResolvedValue({ data: [restRow(43.59, T0)] } as never);
    const { qc, hook, rows } = setup();
    await waitFor(() => expect(rows()).toHaveLength(1));
    const before = qc.getQueryState(DRIVER_POSITIONS_KEY)?.dataUpdatedAt;

    act(() => emitChatBroadcast(EVENT, pushed(40, T0 - 60_000)));

    expect(rows()[0].lat).toBe(43.59);
    expect(qc.getQueryState(DRIVER_POSITIONS_KEY)?.dataUpdatedAt).toBe(before);
    hook.unmount();
  });

  it('keeps the 30s floor poll running while pushes stream in', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const latest = vi
      .spyOn(api, 'driverLatest')
      .mockResolvedValue({ data: [restRow(43.59, T0)] } as never);
    const { hook, rows } = setup();
    await waitFor(() => expect(rows()).toHaveLength(1));
    const callsAfterLoad = latest.mock.calls.length;

    // A ping every second for 40 seconds — the stream that used to reset
    // TanStack's interval before it could ever reach 30s.
    for (let i = 1; i <= 40; i++) {
      act(() => {
        emitChatBroadcast(EVENT, pushed(43.59 + i / 10_000, T0 + i * 1_000));
        vi.advanceTimersByTime(1_000);
      });
    }

    await waitFor(() => expect(latest.mock.calls.length).toBeGreaterThan(callsAfterLoad));
    hook.unmount();
  });
});
