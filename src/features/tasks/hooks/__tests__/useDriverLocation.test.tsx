import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/lib/api', () => ({
  api: { driverLatest: vi.fn(), driverLastPosition: vi.fn(), driverRoute: vi.fn() },
}));

import { api } from '@/lib/api';
import { useDriverLocation } from '../useDriverLocation';

const driverLatest = vi.mocked(api.driverLatest);
const driverLastPosition = vi.mocked(api.driverLastPosition);
const driverRoute = vi.mocked(api.driverRoute);

const OLD = '2026-12-11T16:44:37.000Z';
const lastKnown = {
  driverId: 'd1', name: 'Abdullah Khan', lat: 43.59, lng: -79.64,
  accuracyM: 12, speedMps: 0, headingDeg: 180, recordedAt: OLD,
};

function wrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}

beforeEach(() => {
  driverLatest.mockReset();
  driverLastPosition.mockReset();
  driverRoute.mockReset();
});

describe('useDriverLocation', () => {
  it('uses the live position and never asks for a fallback when the driver is reporting', async () => {
    const live = { ...lastKnown, recordedAt: new Date().toISOString() };
    driverLatest.mockResolvedValue({ data: [live] });
    const { result } = renderHook(() => useDriverLocation('d1'), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.latest).toEqual(live));
    expect(driverLastPosition).not.toHaveBeenCalled();
  });

  it('falls back to the last known position, however old, when the driver went quiet', async () => {
    driverLatest.mockResolvedValue({ data: [] });
    driverLastPosition.mockResolvedValue({ data: lastKnown });
    const { result } = renderHook(() => useDriverLocation('d1'), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(driverLastPosition).toHaveBeenCalledWith('d1');
    expect(result.current.latest).toEqual(lastKnown);
    expect(result.current.error).toBeNull();
  });

  it('never calls the (metered) route endpoint', async () => {
    driverLatest.mockResolvedValue({ data: [] });
    driverLastPosition.mockResolvedValue({ data: lastKnown });
    const { result } = renderHook(() => useDriverLocation('d1'), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(driverRoute).not.toHaveBeenCalled();
  });

  it('shows no position when the driver has never reported', async () => {
    driverLatest.mockResolvedValue({ data: [] });
    driverLastPosition.mockResolvedValue({ data: null });
    const { result } = renderHook(() => useDriverLocation('d1'), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.latest).toBeNull();
  });

  it('treats a failed fallback as "no position", not an error', async () => {
    driverLatest.mockResolvedValue({ data: [] });
    driverLastPosition.mockRejectedValue(new Error('Driver not found'));
    const { result } = renderHook(() => useDriverLocation('d1'), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.latest).toBeNull();
    expect(result.current.error).toBeNull();
  });

  it('asks for nothing when there is no driver', () => {
    const { result } = renderHook(() => useDriverLocation(null), { wrapper: wrapper() });
    expect(result.current.latest).toBeNull();
    expect(result.current.isLoading).toBe(false);
    expect(driverLatest).not.toHaveBeenCalled();
    expect(driverLastPosition).not.toHaveBeenCalled();
  });
});
