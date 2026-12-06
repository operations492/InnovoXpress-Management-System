import { memo } from 'react';
import L from 'leaflet';
import { Marker, Tooltip } from 'react-leaflet';
import type { DriverLatestDto } from '@/lib/api';
import { driverColour } from './pins/pinIcon';
import { POSITION_LIVE_SECONDS } from './hooks/useDriverPositions';

/**
 * Live driver pins.
 *
 * Deliberately a different shape from a task pin — a circle with the driver's
 * face (or initials), not a teardrop — because an operator scanning the map must never have to work out
 * whether a marker is a job or a person. Colour still comes from the roster's
 * `mapColorIndex`, so a driver is the same hue here as on the tasks they carry.
 */

/**
 * Module-level cache, keyed on everything that affects the HTML.
 *
 * A fresh `icon` object makes react-leaflet call `setIcon()`, which rebuilds the
 * marker's DOM element. With positions arriving several times a second that
 * would rebuild every pin continuously and eat the click an operator was making.
 */
const iconCache = new Map<string, L.DivIcon>();

/**
 * Pins with a face, cached apart from the initials-only ones above.
 *
 * The roster hands back a NEW signed photo link on every fetch, so the full URL
 * cannot be part of the key — every roster poll would mint fresh icons and
 * rebuild every marker. The key uses the photo's identity instead (the URL with
 * its query string, i.e. the signature, removed). The catch is that the link an
 * icon was built with expires after about an hour, so an entry is trusted for
 * 45 minutes only; after that the next render rebuilds it with the CURRENT link,
 * provided the roster has actually brought a newer one. A map left open all day
 * therefore rebuilds a pin roughly once per 45 minutes per driver, and never on
 * an ordinary position or roster poll.
 */
const PHOTO_ICON_MAX_AGE_MS = 45 * 60_000;
const photoIconCache = new Map<string, { icon: L.DivIcon; url: string; builtAt: number }>();

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/**
 * Makes a URL safe inside CSS `url("…")` AND inside the double-quoted HTML
 * `style` attribute that carries it: the characters that could close either
 * context are percent-encoded first, then the HTML specials are entity-escaped.
 */
function cssUrl(url: string): string {
  return url
    .replace(/["'()\\]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/\s/g, (c) => encodeURIComponent(c))
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildPin(
  label: string,
  colour: string,
  stale: boolean,
  open: boolean,
  photoUrl: string | null,
): L.DivIcon {
  const size = open ? 36 : 30;
  /*
   * The face is a CSS background layered OVER the initials, not an <img>. If the
   * photo fails to load or its signed link has expired, the background simply
   * never paints and the initials underneath show through — no broken-image
   * icon, no onerror handler, no inline JS. It is inset from the border so the
   * driver's colour stays visible as a ring around the face: routes and tasks
   * are colour-coded to match, so the hue must never be hidden. A stale pin's
   * face is greyed as well as faded (the opacity comes from the parent).
   */
  const face = photoUrl
    ? `<span aria-hidden="true" style="
        position:absolute;inset:2px;border-radius:50%;
        background-image:url(&quot;${cssUrl(photoUrl)}&quot;);
        background-size:cover;background-position:center;background-repeat:no-repeat;
        ${stale ? 'filter:grayscale(1);' : ''}pointer-events:none"></span>`
    : '';
  return L.divIcon({
    className: '',
    html: `<div style="
      width:${size}px;height:${size}px;border-radius:50%;
      background:${colour};${stale ? 'opacity:.45;' : ''}
      border:2.5px solid #fff;
      box-shadow:${open ? `0 0 0 3px ${colour}55,` : ''}0 2px 6px rgba(26,26,46,.4);
      display:flex;align-items:center;justify-content:center;
      color:#fff;font:700 ${open ? 13 : 11}px system-ui;letter-spacing:.02em;cursor:pointer${
        photoUrl ? ';position:relative' : ''
      }"
    >${label}${face}</div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

function driverPin(
  name: string,
  colour: string,
  stale: boolean,
  open: boolean,
  photoUrl: string | null,
): L.DivIcon {
  const label = initials(name);
  const key = `${label}|${colour}|${stale ? 1 : 0}|${open ? 1 : 0}`;

  if (!photoUrl) {
    const hit = iconCache.get(key);
    if (hit) return hit;
    const icon = buildPin(label, colour, stale, open, null);
    iconCache.set(key, icon);
    return icon;
  }

  const photoKey = `${key}|${photoUrl.split('?')[0]}`;
  const now = Date.now();
  const cached = photoIconCache.get(photoKey);
  // Reuse while young, and also once old if the roster has not yet brought a
  // newer link — rebuilding with the same URL would cost a DOM rebuild for nothing.
  if (cached && (now - cached.builtAt < PHOTO_ICON_MAX_AGE_MS || cached.url === photoUrl)) {
    return cached.icon;
  }
  const icon = buildPin(label, colour, stale, open, photoUrl);
  photoIconCache.set(photoKey, { icon, url: photoUrl, builtAt: now });
  return icon;
}

function ago(iso: string): string {
  const secs = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (secs < 60) return `${secs}s ago`;
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  return `${Math.round(mins / 60)}h ago`;
}

interface DriverLayerProps {
  positions: DriverLatestDto[];
  /** From the roster — the single source of truth for a driver's hue. */
  colorIndexOf: (driverId: string) => number | undefined;
  /** From the roster — the driver's short-lived signed photo link, or null for initials only. */
  photoOf: (driverId: string) => string | null;
  /** Opens the driver widget. Must be `useCallback`-stable or every marker remounts. */
  onSelect: (driverId: string) => void;
  openDriverId: string | null;
}

function DriverLayerImpl({
  positions,
  colorIndexOf,
  photoOf,
  onSelect,
  openDriverId,
}: DriverLayerProps) {
  const now = Date.now();

  return (
    <>
      {positions.map((d) => {
        const index = colorIndexOf(d.driverId);
        const colour = index !== undefined ? driverColour(index) : '#64748B';
        /*
         * Stale pins fade, they do not vanish. "Ali, last seen 6 minutes ago" is
         * information an operator can act on; a pin that quietly disappears just
         * looks like the driver was never there.
         */
        const stale = (now - Date.parse(d.recordedAt)) / 1000 > POSITION_LIVE_SECONDS;
        const open = d.driverId === openDriverId;

        return (
          <Marker
            key={d.driverId}
            position={[d.lat, d.lng]}
            icon={driverPin(d.name, colour, stale, open, photoOf(d.driverId))}
            eventHandlers={{ click: () => onSelect(d.driverId) }}
            // Above task pins, so a driver is never hidden under the job they
            // are standing on — which is exactly when you want to see them.
            zIndexOffset={1000}
          >
            <Tooltip direction="top" offset={[0, -16]}>
              <span className="font-medium">{d.name}</span>
              <br />
              <span className="text-[11px]">
                {ago(d.recordedAt)}
                {stale && ' · stale'}
              </span>
            </Tooltip>
          </Marker>
        );
      })}
    </>
  );
}

export const DriverLayer = memo(DriverLayerImpl);
