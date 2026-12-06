import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { DriverLatestDto } from '@/lib/api';
import { subscribeToDriverPositions } from '@/lib/driverRealtime';

/**
 * Where every on-shift driver is right now.
 *
 * Reads `driver_positions` — **one row per driver, overwritten forever** — not
 * `driver_locations`, which is the append-only trail. That split exists because
 * answering "where is everyone" from the history table made liveness depend on
 * *movement*: a courier parked at a warehouse stopped writing rows and silently
 * vanished off the map. Use the history table only for a driver's path.
 */
export const DRIVER_POSITIONS_KEY = ['drivers', 'positions'] as const;

/**
 * Older than this and the pin is stale.
 *
 * Mirrors the backend's `POSITION_LIVE_SECONDS` (120). It is not enforced here —
 * a stale driver is faded rather than hidden, because "last seen 6 minutes ago"
 * is information and a disappearing pin is not.
 */
export const POSITION_LIVE_SECONDS = 120;

/** How often the floor poll re-reads every position (see below). */
const POSITIONS_POLL_MS = 30_000;

export function useDriverPositions(enabled: boolean) {
  const qc = useQueryClient();

  const query = useQuery({
    queryKey: DRIVER_POSITIONS_KEY,
    queryFn: () => api.driverLatest().then((r) => r.data),
    enabled,
    staleTime: 15_000,
  });

  /*
   * The 30s floor, run by hand rather than with `refetchInterval`.
   *
   * A floor, not the mechanism: positions normally arrive over the
   * `dispatch:drivers` push feed; this catches a dropped socket, a lost
   * broadcast, a driver who clocked off (the trigger stops announcing them) and
   * the wall-mounted dispatch screen that never fires a focus event.
   *
   * Not `refetchInterval`, because TanStack restarts that timer on EVERY cache
   * write (QueryObserver.onQueryUpdate → #updateTimers), and the pushes below
   * write several times a second. With any driver pinging, the floor never
   * reached 30s and never ran — a map whose pushes were being dropped froze
   * until a full reload. A plain interval cannot be starved that way. Paused
   * while the tab is hidden, as `refetchIntervalInBackground: false` was.
   */
  useEffect(() => {
    if (!enabled) return;
    const id = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') {
        void qc.refetchQueries({ queryKey: DRIVER_POSITIONS_KEY, type: 'active' });
      }
    }, POSITIONS_POLL_MS);
    return () => window.clearInterval(id);
  }, [enabled, qc]);

  /*
   * Patch, do not invalidate.
   *
   * The opposite of `DispatchRealtimeProvider`, deliberately: that payload is
   * `{id, op}` with no data, so it can only ask for a refetch. This payload IS
   * the whole state of one pin, and positions land several times a second per
   * driver — refetching the roster on each would be pathological.
   */
  useEffect(() => {
    if (!enabled) return;

    return subscribeToDriverPositions({
      onPosition: (p) => {
        const next: DriverLatestDto = {
          driverId: p.driverId,
          name: p.name,
          lat: p.lat,
          lng: p.lng,
          accuracyM: p.accuracyM,
          speedMps: p.speedMps,
          headingDeg: p.headingDeg,
          recordedAt: p.recordedAt,
        };
        const prev = qc.getQueryData<DriverLatestDto[]>(DRIVER_POSITIONS_KEY);
        if (!prev) {
          qc.setQueryData<DriverLatestDto[]>(DRIVER_POSITIONS_KEY, [next]);
          return;
        }

        const i = prev.findIndex((d) => d.driverId === p.driverId);
        if (i === -1) {
          qc.setQueryData<DriverLatestDto[]>(DRIVER_POSITIONS_KEY, [...prev, next]);
          return;
        }

        // Events can arrive out of order after a reconnect — a phone flushing
        // a queued backlog replays old fixes. Dragging a pin backwards in time
        // looks like the driver reversing down the street. A rejected fix
        // writes NOTHING: even an unchanged setQueryData counts as an update
        // to every observer, so skipping the write keeps a stream of stale
        // fixes from looking like activity.
        if (Date.parse(prev[i].recordedAt) > Date.parse(next.recordedAt)) return;

        const copy = prev.slice();
        copy[i] = next;
        qc.setQueryData<DriverLatestDto[]>(DRIVER_POSITIONS_KEY, copy);
      },
      // Fires on first join and on every reconnect, so the gap while the socket
      // was down is closed by a real fetch rather than assumed away.
      onSubscribed: () => void qc.invalidateQueries({ queryKey: DRIVER_POSITIONS_KEY }),
    });
  }, [enabled, qc]);

  return query;
}
