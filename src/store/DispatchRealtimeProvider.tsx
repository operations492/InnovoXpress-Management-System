import { useCallback, useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/state/AuthProvider';
import { subscribeToDispatch } from '@/lib/mapRealtime';
import { MAP_DRIVERS_KEY, MAP_PINS_KEY } from '@/features/map/hooks/useMapData';
import { CONSIGNMENT_QUOTES_KEY, CONSIGNMENTS_KEY } from '@/store/TasksProvider';
import { opsLogKey } from '@/features/opsLog/useOpsLog';

/**
 * Keeps the dispatch map AND the Consignments screen current: a status a driver
 * changes on the phone shows here within a couple of seconds, and an order that
 * is open (its window, its proof panel) refreshes too.
 *
 * Mounted app-wide rather than on /map, for three reasons: `removeChannel` is
 * async, so route churn would produce join-while-leaving races; invalidating a
 * query that has no observers is free (TanStack marks it stale without
 * fetching), so an always-on subscription costs nothing and the map is fresh the
 * instant it opens; and a driver-role token failing a private-topic join could
 * retry-loop, so the role gate is needed either way.
 *
 * Renders nothing and holds no state — it only invalidates.
 */

/** Trailing debounce, so an item-heavy edit's burst becomes one refetch. */
const DEBOUNCE_MS = 600;
/** …but never wait longer than this while changes keep arriving. */
const MAX_WAIT_MS = 2_000;

export function DispatchRealtimeProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const { user } = useAuth();

  // Drivers are not dispatchers; the Postgres policy would refuse the join.
  const isOps = user.role === 'operator' || user.role === 'admin';

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const firstAt = useRef<number | null>(null);
  /** Orders named since the last refresh, so only those detail views refetch. */
  const changed = useRef<Set<string>>(new Set());

  /**
   * `all` after a (re)join, when there is no telling what was missed.
   *
   * The order list is invalidated with `exact`: other queries under
   * ['consignments', …] are the nearest-driver ranking and the road line, which
   * are paid Google Routes calls and must not refetch on every status change.
   */
  const invalidateNow = useCallback(
    (all = false) => {
      timer.current = null;
      firstAt.current = null;
      void qc.invalidateQueries({ queryKey: MAP_PINS_KEY });
      void qc.invalidateQueries({ queryKey: MAP_DRIVERS_KEY });
      void qc.invalidateQueries({ queryKey: CONSIGNMENTS_KEY, exact: true });
      // A planned route's stop statuses and progress follow its orders. Its read
      // never calls Google (the line is saved), so refetching it here is free.
      void qc.invalidateQueries({ queryKey: ['routes'] });
      /*
       * An order's quotes (its lock, "changed since quote", price log) follow the
       * order, but are only marked stale: the next View/Edit open refetches them.
       * Not refetched in place, because this fires ~600 ms after an order save —
       * often while the Edit window is still saving a quote version — and a read
       * that started before that save committed would land after it and overwrite
       * the saved answer the window writes into this key.
       */
      const staleQuotes = (key: readonly unknown[]) => {
        void qc.invalidateQueries({ queryKey: key, refetchType: 'none' });
      };
      // A note insert or close-out fires the same {id, op} as any order change
      // (the trigger on consignment_notes), so the Ops Log follows it here.
      if (all) {
        void qc.invalidateQueries({ queryKey: ['consignment'] });
        void qc.invalidateQueries({ queryKey: ['pod'] });
        void qc.invalidateQueries({ queryKey: ['consignment-notes'] });
        staleQuotes(CONSIGNMENT_QUOTES_KEY);
      } else {
        for (const id of changed.current) {
          void qc.invalidateQueries({ queryKey: ['consignment', id] });
          void qc.invalidateQueries({ queryKey: ['pod', id] });
          void qc.invalidateQueries({ queryKey: opsLogKey(id) });
          staleQuotes([...CONSIGNMENT_QUOTES_KEY, id]);
        }
      }
      changed.current.clear();
    },
    [qc],
  );

  /**
   * Trailing only — no leading edge. A refetch fired the instant a change
   * arrives can beat the write's own visibility and cache a stale result.
   */
  const scheduleInvalidate = useCallback(() => {
    const now = Date.now();
    if (firstAt.current === null) firstAt.current = now;
    if (timer.current) clearTimeout(timer.current);

    const elapsed = now - firstAt.current;
    const wait = Math.max(0, Math.min(DEBOUNCE_MS, MAX_WAIT_MS - elapsed));
    timer.current = setTimeout(() => invalidateNow(), wait);
  }, [invalidateNow]);

  useEffect(() => {
    if (!isOps) return;

    const unsubscribe = subscribeToDispatch({
      onChange: (change) => {
        changed.current.add(change.id);
        scheduleInvalidate();
      },
      // Reconnect after a sleep or a dropped socket: refetch immediately rather
      // than waiting for the next change, which may never come.
      onSubscribed: () => invalidateNow(true),
    });

    return () => {
      unsubscribe();
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
      }
    };
  }, [isOps, scheduleInvalidate, invalidateNow]);

  return <>{children}</>;
}
