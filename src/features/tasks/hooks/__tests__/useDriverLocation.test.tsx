import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/lib/api', () => ({
  api: { driverLatest: vi.fn(), driverRoute: vi.fn() },
}));

import { api } from '@/lib/api';
import { useDriverLocation } from '../useDriverLocation';

const driverLatest = vi.mocked(api.driverLatest);
const driverRoute = vi.mocked(api.driverRoute);

const OLD = '2026-12-11T16:44:37.000Z';

function wrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}

function route(from: { lat: number; lng: number; recordedAt: string } | null) {
  return {
    available: !!from,
    reason: from ? null : 'no-position',
    warning: null,
    driver: { id: 'd1', name: 'Abdullah Khan', onShift: true, active: true },
    pickup: { lat: 43.6, lng: -79.6, line1: '1 Main St', province: 'ON', city: 'Mississauga' },
    orderNo: 'APE-20261207-0003',
    from,
    points: [],
    distanceM: null,
    durationS: null,
    staleSeconds: null,
    trafficAware: true,
  } as Awaited<ReturnType<typeof api.driverRoute>>;
}

beforeEach(() => {
  driverLatest.mockReset();
  driverRoute.mockReset();
});

describe('useDriverLocation', () => {
  it('uses the live position and never asks for a fallback when the driver is reporting', async () => {
    const live = {
      driverId: 'd1', name: 'Abdullah Khan', lat: 43.7, lng: -79.4,
      accuracyM: 8, speedMps: 3, headingDeg: 90, recordedAt: new Date().toISOString(),
    };
    driverLatest.mockResolvedValue({ data: [live] });
    const { result } = renderHook(() => useDriverLocation('d1', 'c1'), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.latest).toEqual(live));
    expect(driverRoute).not.toHaveBeenCalled();
  });

  it('falls back to the last known position, however old, when the driver went quiet', async () => {
    driverLatest.mockResolvedValue({ data: [] });
    driverRoute.mockResolvedValue(route({ lat: 43.59, lng: -79.64, recordedAt: OLD }));
    const { result } = renderHook(() => useDriverLocation('d1', 'c1'), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(driverRoute).toHaveBeenCalledWith('c1', 'd1');
    expect(result.current.latest).toMatchObject({
      driverId: 'd1', lat: 43.59, lng: -79.64, recordedAt: OLD, headingDeg: null, accuracyM: null,
    });
    expect(result.current.error).toBeNull();
  });

  it('shows no position when the driver has never reported', async () => {
    driverLatest.mockResolvedValue({ data: [] });
    driverRoute.mockResolvedValue(route(null));
    const { result } = renderHook(() => useDriverLocation('d1', 'c1'), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.latest).toBeNull();
  });

  it('treats a failed fallback as "no position", not an error', async () => {
    driverLatest.mockResolvedValue({ data: [] });
    driverRoute.mockRejectedValue(new Error('Pickup has no coordinates'));
    const { result } = renderHook(() => useDriverLocation('d1', 'c1'), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.latest).toBeNull();
    expect(result.current.error).toBeNull();
  });

  it('makes no fallback call without an order', async () => {
    driverLatest.mockResolvedValue({ data: [] });
    const { result } = renderHook(() => useDriverLocation('d1'), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.latest).toBeNull();
    expect(driverRoute).not.toHaveBeenCalled();
  });
});
