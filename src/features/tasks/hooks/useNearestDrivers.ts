import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '@/lib/api';
import type { NearestDriverDto, NearestDriversResponse } from '@/lib/api';

/**
 * Drivers ranked by driving time to one order's pickup — taken as a SNAPSHOT.
 *
 * Each opening of the assign picker measures once. Nothing refreshes that answer
 * by itself afterwards — no interval, no refetch on window focus or reconnect —
 * and the picker shows how old it is beside a Refresh button, so every new
 * measurement is one the operator asked for.
 *
 * This used to poll every 15s, and that was wrong three ways:
 *  - the driver pins jumped about on the map while the operator was reading it;
 *  - the list could re-rank under the cursor, so a click aimed at one driver
 *    landed on another;
 *  - every poll while a driver was moving was a new, billed Google Routes
 *    request. The server's matrix cache is keyed on exact coordinates, and a
 *    moving driver never repeats one, so polling never hit that cache.
 *
 * "One snapshot per opening" has to hold however the picker is mounted. Mounted
 * fresh for each opening, `refetchOnMount: 'always'` measures again. Kept mounted
 * and merely disabled while closed, no mount option ever fires — and with
 * `staleTime: Infinity`, re-enabling would quietly show the last opening's answer
 * as if it were new — so closing forgets the snapshot (below).
 *
 * Row ORDER is not decided here: rows come back in the server's rank order, and
 * the picker freezes the order it first showed for the length of one opening.
 */

const NO_ROWS: NearestDriverDto[] = [];

export interface NearestDriversResult {
  /** In the server's rank order. Display order is the picker's business. */
  rows: NearestDriverDto[];
  meta: NearestDriversResponse['meta'] | null;
  isLoading: boolean;
  /** Any measurement in flight, including one the operator asked for. */
  isFetching: boolean;
  /** When the snapshot on screen was measured (epoch ms); 0 before the first. */
  dataUpdatedAt: number;
  /** Take a new snapshot — the only way one is taken once the picker is open. */
  refetch: () => Promise<unknown>;
  /** 409 when the pickup was never pinned — a real state, not a failure. */
  unmappable: boolean;
  error: Error | null;
}

export function useNearestDrivers(
  consignmentId: string | null,
  enabled: boolean,
): NearestDriversResult {
  const on = enabled && !!consignmentId;
  const queryClient = useQueryClient();

  const query = useQuery({
    // Nested under ['consignments'] so TasksProvider.invalidateAll() reaches it:
    // assigning a driver changes their load, which is shown in this list.
    queryKey: ['consignments', 'nearest-drivers', consignmentId],
    queryFn: () => api.nearestDrivers(consignmentId as string),
    enabled: on,
    // A snapshot: never stale by age, never refreshed behind the operator's back.
    staleTime: Infinity,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    // A 409 (no pickup coordinates) will never succeed on retry.
    retry: false,
  });

  /*
   * Closing the picker (or switching order, or unmounting) forgets the snapshot,
   * so the next opening measures afresh and shows "Measuring…" rather than an old
   * answer dressed as a new one. Removing a query never fetches.
   *
   * Deferred, and only for a query nobody is showing by then: React StrictMode
   * unmounts and remounts at once in development, and that must not throw away a
   * measurement already on its way — nor may closing one picker pull the answer
   * out from under another still open on the same order.
   */
  useEffect(() => {
    if (!on) return;
    const queryKey = ['consignments', 'nearest-drivers', consignmentId];
    return () => {
      setTimeout(() => {
        queryClient.removeQueries({ queryKey, exact: true, type: 'inactive' });
      }, 0);
    };
  }, [on, consignmentId, queryClient]);

  // A 409 means the pickup was never pinned. That is a state to explain, not an
  // error to report, so it is separated from genuine failures here.
  const unmappable = query.error instanceof ApiError && query.error.status === 409;

  return {
    rows: query.data?.data ?? NO_ROWS,
    meta: query.data?.meta ?? null,
    isLoading: on && query.isPending,
    isFetching: query.isFetching,
    dataUpdatedAt: query.dataUpdatedAt,
    refetch: query.refetch,
    unmappable,
    error: unmappable ? null : ((query.error as Error | null) ?? null),
  };
}
