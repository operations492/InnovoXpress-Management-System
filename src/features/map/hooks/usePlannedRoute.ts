import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { RouteDto, RouteOptimiseDto } from '@/lib/api';

/**
 * A driver's planned run.
 *
 * Nested under `['routes']` rather than `['consignments']`: a plan is not a
 * consignment, and `TasksProvider.invalidateAll()` fires after every assign and
 * status change — refetching a route (which costs an OSRM redraw) on every
 * unrelated task edit would be waste.
 *
 * Not polled. A plan changes when someone edits it, not on a timer.
 */
export const routeKey = (driverId: string | null) => ['routes', 'driver', driverId] as const;

export function usePlannedRoute(driverId: string | null, enabled = true) {
  const query = useQuery({
    queryKey: routeKey(driverId),
    queryFn: () => api.routeForDriver(driverId as string),
    enabled: enabled && !!driverId,
    staleTime: 30_000,
  });

  return {
    route: query.data?.route ?? null,
    isLoading: enabled && !!driverId && query.isPending,
    error: (query.error as Error | null) ?? null,
  };
}

export function useRouteActions() {
  const qc = useQueryClient();

  /** Refresh the plan and the map rows — a new route changes assignments too. */
  const refresh = (driverId: string) => {
    void qc.invalidateQueries({ queryKey: routeKey(driverId) });
    void qc.invalidateQueries({ queryKey: ['consignments'] });
    void qc.invalidateQueries({ queryKey: ['drivers'] });
  };

  const create = useMutation({
    mutationFn: (input: Parameters<typeof api.createRoute>[0]) => api.createRoute(input),
    onSuccess: (route) => refresh(route.driver.id),
  });

  const assignBulk = useMutation({
    mutationFn: ({ ids, driverId }: { ids: string[]; driverId: string }) =>
      api.assignBulk(ids, driverId),
    onSuccess: (_r, vars) => refresh(vars.driverId),
  });

  /**
   * The same set as `assignBulk` — consignments (map pins are nested under it),
   * drivers, and the planned route. The orders may have come from several drivers,
   * so every cached plan is refreshed rather than one driver's.
   */
  const unassignBulk = useMutation({
    mutationFn: (ids: string[]) => api.unassignBulk(ids),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['routes'] });
      void qc.invalidateQueries({ queryKey: ['consignments'] });
      void qc.invalidateQueries({ queryKey: ['drivers'] });
    },
  });

  const reorder = useMutation({
    mutationFn: ({
      routeId,
      consignmentIds,
      version,
      recalculate,
    }: {
      routeId: string;
      consignmentIds: string[];
      version: number;
      recalculate?: boolean;
    }) => api.reorderRoute(routeId, consignmentIds, version, recalculate),
    // Written straight into the cache rather than invalidated: the response IS the
    // whole new route, so a refetch would redraw an identical line for nothing.
    onSuccess: (route) => qc.setQueryData(routeKey(route.driver.id), { route }),
  });

  /** Redraw the saved order on the road; the response is the whole route, as with a reorder. */
  const recalculate = useMutation({
    mutationFn: ({ routeId, version }: { routeId: string; version: number }) =>
      api.recalculateRoute(routeId, version),
    onSuccess: (route) => qc.setQueryData(routeKey(route.driver.id), { route }),
  });

  const optimise = useMutation<RouteOptimiseDto, Error, string>({
    mutationFn: (routeId: string) => api.optimiseRoute(routeId),
  });

  const clear = useMutation({
    mutationFn: (driverId: string) => api.clearRoute(driverId),
    onSuccess: (_r, driverId) => {
      qc.setQueryData(routeKey(driverId), { route: null as RouteDto | null });
      refresh(driverId);
    },
  });

  const send = useMutation({
    mutationFn: (routeId: string) => api.sendRoute(routeId),
    // Same shape as `routeForDriver`, so it goes straight into the cache like a reorder.
    onSuccess: (res) => {
      if (res.route) qc.setQueryData(routeKey(res.route.driver.id), { route: res.route });
    },
  });

  const removeStop = useMutation({
    mutationFn: ({
      routeId,
      consignmentId,
      version,
    }: {
      routeId: string;
      consignmentId: string;
      version: number;
    }) => api.removeRouteStop(routeId, consignmentId, version),
    // The response is the whole new route (as with a reorder); the map rows are
    // refreshed as on a clear, since a stop has left the plan.
    onSuccess: (route) => {
      qc.setQueryData(routeKey(route.driver.id), { route });
      void qc.invalidateQueries({ queryKey: ['consignments'] });
      void qc.invalidateQueries({ queryKey: ['drivers'] });
    },
  });

  return {
    create,
    assignBulk,
    unassignBulk,
    reorder,
    recalculate,
    optimise,
    clear,
    send,
    removeStop,
  };
}
