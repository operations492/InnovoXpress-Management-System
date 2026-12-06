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
 */

const POLL_MS = 5_000;

export interface DriverLocationResult {
  /** Newest position, or null when the driver has not reported in 60 minutes. */
  latest: DriverLatestDto | null;
  isLoading: boolean;
  error: Error | null;
}

export function useDriverLocation(driverId: string | null): DriverLocationResult {
  const on = !!driverId;

  const latest = useQuery({
    queryKey: ['driver-latest'],
    queryFn: () => api.driverLatest(),
    enabled: on,
    staleTime: 0,
    refetchInterval: POLL_MS,
  });

  // `latest` returns every driver who reported in the last hour; absence simply
  // means this one has not, which is a normal state rather than an error.
  const mine = latest.data?.data.find((d) => d.driverId === driverId) ?? null;

  return {
    latest: mine,
    isLoading: on && latest.isPending,
    error: (latest.error as Error | null) ?? null,
  };
}
