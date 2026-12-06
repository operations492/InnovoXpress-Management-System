import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { DriverRouteDto } from '@/lib/api';

/**
 * The road line from one selected driver to an order's pickup.
 *
 * **Part of the picker's snapshot, never refreshed by itself.** A route answers
 * "what would happen if I sent this driver", not "where are they", and it is drawn
 * beside a ranking that is itself a snapshot. So no polling, no refetch on window
 * focus or reconnect, and no expiry by age (`staleTime: Infinity`). The line changes
 * only when the operator picks another driver, or presses the picker's Refresh —
 * which invalidates every line for the order (`['consignments', 'driver-route',
 * consignmentId]`) so the selected one is redrawn from where the driver is now.
 *
 * Every line is a billed Google Routes request, which is the other reason not to
 * redraw one nobody asked for. Reselecting a driver within one opening reuses the
 * line already drawn; the next opening starts clean (below).
 */
export function useDriverRoute(consignmentId: string | null, driverId: string | null) {
  const on = !!consignmentId && !!driverId;
  const queryClient = useQueryClient();

  const query = useQuery({
    // Under ['consignments'] like the rest, so TasksProvider.invalidateAll() clears
    // it — assigning the order makes the "would you send them" question moot.
    queryKey: ['consignments', 'driver-route', consignmentId, driverId],
    queryFn: () => api.driverRoute(consignmentId as string, driverId as string),
    enabled: on,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    // A 409 (no pickup pin) or 404 will not succeed on retry.
    retry: false,
  });

  /*
   * The picker passes a null order while it is closed, so this cleanup runs when it
   * closes (or the order changes, or it unmounts) and forgets that order's lines.
   * Without it, `staleTime: Infinity` would let the next opening — with freshly
   * measured pins — reuse a line drawn from where a driver was minutes ago.
   * Deferred and inactive-only for the same StrictMode reason as useNearestDrivers;
   * removing never fetches.
   */
  useEffect(() => {
    if (!consignmentId) return;
    const queryKey = ['consignments', 'driver-route', consignmentId];
    return () => {
      setTimeout(() => {
        queryClient.removeQueries({ queryKey, type: 'inactive' });
      }, 0);
    };
  }, [consignmentId, queryClient]);

  return {
    route: (query.data ?? null) as DriverRouteDto | null,
    isLoading: on && query.isPending,
    error: (query.error as Error | null) ?? null,
  };
}
