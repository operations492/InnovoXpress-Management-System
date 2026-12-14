/**
 * Distance formatting.
 *
 * This file once held GPS trail cleaning; the trail endpoint is gone and only
 * the distance formatter remains (used by the assign picker's ranking rows).
 *
 * Framework-free, like the rest of src/domain.
 */

export function formatDistance(m: number): string {
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
}
