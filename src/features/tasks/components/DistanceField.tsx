/**
 * The order's billable distance, read-only.
 *
 * The number is the system's, never the operator's: the backend measures the
 * driving route between the two pins (Google Routes, avoiding tolls) once the
 * order is logged, and invoice pricing reads exactly that. This field only lets
 * the operator SEE it before saving — so it is an <output>, not an <input>, and
 * there is nothing to type into.
 *
 * Two sources, cheapest first:
 *  - The order's saved distance, when the pins on the form are still the pins it
 *    was measured for (compared at 6 decimals, ~0.1 m). No request at all.
 *  - Otherwise a preview from POST /api/consignments/distance, which stores
 *    nothing and shares the backend's one-hour cache with the measurement taken
 *    on save — so previewing and then saving costs one metered call, not two.
 *    `staleTime: Infinity` keeps a re-render or a re-opened form from asking again
 *    for the same pair of pins.
 */
import { useQuery } from '@tanstack/react-query';
import { Card, Icon } from '@/ui';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

/** The order's saved distance and the pins it was measured for. */
export interface SavedDistance {
  km: number | null;
  dispatchLat: number | null;
  dispatchLng: number | null;
  destLat: number | null;
  destLng: number | null;
}

interface DistanceFieldProps {
  dispatchLat: number | null | undefined;
  dispatchLng: number | null | undefined;
  destLat: number | null | undefined;
  destLng: number | null | undefined;
  saved?: SavedDistance | null;
}

const isCoord = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n);

/** Six decimals: the precision the picker stores, and the cache key's grain. */
const fix6 = (n: number | null | undefined) => (isCoord(n) ? n.toFixed(6) : null);

const formatKm = (km: number) =>
  `${km.toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} km`;

const HINT = 'Driving route between the two pins, avoiding tolls. Set by the system — not editable.';

export function DistanceField({ dispatchLat, dispatchLng, destLat, destLng, saved }: DistanceFieldProps) {
  const pins = [fix6(dispatchLat), fix6(dispatchLng), fix6(destLat), fix6(destLng)] as const;
  const bothSet = pins.every((p) => p !== null);

  const usesSaved =
    bothSet &&
    saved != null &&
    saved.km != null &&
    pins[0] === fix6(saved.dispatchLat) &&
    pins[1] === fix6(saved.dispatchLng) &&
    pins[2] === fix6(saved.destLat) &&
    pins[3] === fix6(saved.destLng);

  const preview = useQuery({
    queryKey: ['consignment-distance', ...pins],
    queryFn: () =>
      api.previewDistance(
        { lat: dispatchLat as number, lng: dispatchLng as number },
        { lat: destLat as number, lng: destLng as number },
      ),
    enabled: bothSet && !usesSaved,
    staleTime: Infinity,
    gcTime: 60 * 60 * 1000,
    retry: false,
  });

  /** What the box shows, and whether it is a value or a muted note. */
  let content: { text: string; tone: 'value' | 'muted' | 'warning' };
  if (!bothSet) {
    content = { text: 'Set both map pins to see the distance.', tone: 'muted' };
  } else if (usesSaved) {
    content = { text: formatKm(saved!.km as number), tone: 'value' };
  } else if (preview.isError) {
    content = {
      text: "Couldn't measure the distance — it will be measured when the order is saved.",
      tone: 'muted',
    };
  } else if (preview.data) {
    const d = preview.data;
    content =
      d.distanceKm != null
        ? { text: formatKm(d.distanceKm), tone: 'value' }
        : {
            text: d.message ?? 'Distance unavailable — it will be measured when the order is saved.',
            tone: d.available === false ? 'warning' : 'muted',
          };
  } else {
    content = { text: 'Measuring…', tone: 'muted' };
  }

  return (
    <Card>
      <div className="flex min-w-0 flex-col gap-1.5" data-testid="distance-field">
        <span className="text-xs font-medium text-muted-foreground">Billable distance</span>
        <div className="flex flex-col gap-1.5 @4xl:flex-row @4xl:items-center @4xl:gap-3">
          {/* A disabled-input look on purpose: it reads as a field, and as one that is not yours to change. */}
          <output
            role="status"
            aria-label="Billable distance"
            aria-live="polite"
            className="flex min-h-9 w-full cursor-default items-center gap-2 rounded-md border border-input bg-mutedbg px-3 py-1.5 text-sm @4xl:w-80 @4xl:shrink-0"
          >
            <Icon name="navigation" size={14} aria-hidden className="shrink-0 text-muted-foreground" />
            <span
              className={cn(
                'min-w-0',
                content.tone === 'value' && 'font-mono font-medium tabular-nums text-foreground',
                content.tone === 'muted' && 'text-xs text-muted-foreground',
                content.tone === 'warning' && 'text-xs text-warning',
              )}
            >
              {content.text}
            </span>
          </output>
          <p className="text-xs text-muted-foreground">{HINT}</p>
        </div>
      </div>
    </Card>
  );
}
