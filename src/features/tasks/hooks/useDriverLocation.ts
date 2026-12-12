import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { DriverLatestDto } from '@/lib/api';

/**
 * One driver's current position — where they are now, not where they have been.
 *
 * Polls rather than subscribes. The `dispatch:drivers` push feed exists (the
 * dispatch map uses it), but one window following one driver does not need it:
 * a 5s poll of the small latest-positions list costs nothing, has no socket to
 * authorise or lose, and cannot hit the push-starves-refetchInterval trap the
 * map had to work around (see useDriverPositions).
 *
 * The global query client sets `staleTime: 30_000` and no interval, so both are
 * overridden here.
 *
 * Pass `null` to stop polling (no driver, or the screen showing it is closed).
 *
 * The latest-positions list only holds drivers who reported in the last couple
 * of minutes (POSITION_LIVE_SECONDS on the server), so a driver whose phone went
 * quiet drops out of it. When that happens and an order is given, the hook falls
 * back to the order's driver-route answer, whose `from` is the driver's last
 * known position however old — exactly what an operator needs when a driver has
 * gone silent. That call is metered (Google Routes) but cached server-side per
 * position for an hour, and it runs only while the driver is missing from the
 * live list. If it cannot answer (engine down, no pickup pin) the window simply
 * shows no position, as before.
 */

const POLL_MS = 5_000;
/** The last-known fallback changes rarely; a slow re-check notices a newer one. */
const LAST_KNOWN_POLL_MS = 60_000;

export interface DriverLocationResult {
  /**
   * Newest position: live when the driver reported in the last couple of
   * minutes, otherwise their last known one (any age), or null if there is none.
   */
  latest: DriverLatestDto | null;
  isLoading: boolean;
  error: Error | null;
}

export function useDriverLocation(
  driverId: string | null,
  consignmentId: string | null = null,
): DriverLocationResult {
  const on = !!driverId;

  const latest = useQuery({
    queryKey: ['driver-latest'],
    queryFn: () => api.driverLatest(),
    enabled: on,
    staleTime: 0,
    refetchInterval: POLL_MS,
  });

  // `latest` returns only drivers who reported in the last couple of minutes;
  // absence means this one has not, which is a normal state rather than an error.
  const mine = latest.data?.data.find((d) => d.driverId === driverId) ?? null;

  // Missing from the live list → ask for the last known position instead.
  const wantLastKnown = on && !!consignmentId && latest.isSuccess && !mine;
  const lastKnown = useQuery({
    queryKey: ['driver-last-known', consignmentId, driverId],
    queryFn: () => api.driverRoute(consignmentId!, driverId!),
    enabled: wantLastKnown,
    staleTime: LAST_KNOWN_POLL_MS,
    refetchInterval: LAST_KNOWN_POLL_MS,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const from = wantLastKnown ? lastKnown.data?.from : null;
  const fallback: DriverLatestDto | null =
    from && lastKnown.data
      ? {
          driverId: driverId!,
          name: lastKnown.data.driver.name,
          lat: from.lat,
          lng: from.lng,
          accuracyM: null,
          speedMps: null,
          headingDeg: null,
          recordedAt: from.recordedAt,
        }
      : null;

  return {
    latest: mine ?? fallback,
    // Wait for the fallback too, so the window does not flash "no position"
    // and its map frames the driver's last known spot when it first mounts.
    isLoading: on && (latest.isPending || (wantLastKnown && lastKnown.isPending)),
    // A fallback failure (e.g. the pickup has no pin) is not shown as an error:
    // the window just has no position to draw, as it did before.
    error: (latest.error as Error | null) ?? null,
  };
}
