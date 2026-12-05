/**
 * Every time the console shows or accepts is in the BUSINESS's time zone, not
 * the browser's.
 *
 * The server stores moments (UTC) and owns the zone: `BUSINESS_TIME_ZONE` on the
 * backend, sent with `/api/auth/me` and applied by `AuthProvider` before any
 * store mounts. So a dispatcher whose laptop is set to Karachi still sees and
 * types Toronto times, and switching the business to Pakistan is one variable on
 * the server. Framework-free on purpose, like the rest of `domain/`.
 *
 * Two shapes of Date appear in the console and must not be confused:
 *  - a MOMENT — a real instant from the API (createdAt, deliverBefore …);
 *  - a WALL CLOCK — a plain local `Date` whose y/m/d/h/m fields ARE the business
 *    time (what the date pickers, calendars and "today" maths pass around). It is
 *    never sent anywhere until `wallToMoment` turns it back into a moment.
 */

const DEFAULT_ZONE = 'America/Toronto';
let zone = DEFAULT_ZONE;

/** Adopt the zone the server sent. An unknown name is ignored rather than crashing. */
export function setBusinessTimeZone(tz: string | null | undefined): void {
  if (!tz) return;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz });
    if (tz !== zone) {
      zone = tz;
      partsFormat = null;
    }
  } catch {
    /* keep the previous zone */
  }
}

/** The zone every time is read in, e.g. "America/Toronto". */
export function businessTimeZone(): string {
  return zone;
}

let partsFormat: Intl.DateTimeFormat | null = null;
function parts(): Intl.DateTimeFormat {
  partsFormat ??= new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
  });
  return partsFormat;
}

const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export interface ZonedParts {
  year: number;
  /** 1–12. */
  month: number;
  day: number;
  /** 0–23. */
  hour: number;
  minute: number;
  second: number;
  /** 0 = Sunday … 6 = Saturday. */
  weekday: number;
}

const toDate = (at: Date | string | number) => (at instanceof Date ? at : new Date(at));

/** A moment as the business's clock and calendar show it. */
export function zonedParts(at: Date | string | number): ZonedParts {
  const p: Record<string, string> = {};
  for (const { type, value } of parts().formatToParts(toDate(at))) p[type] = value;
  return {
    year: Number(p.year),
    month: Number(p.month),
    day: Number(p.day),
    hour: Number(p.hour) % 24,
    minute: Number(p.minute),
    second: Number(p.second),
    weekday: WEEKDAY[p.weekday ?? ''] ?? 0,
  };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The business day a moment falls on, "YYYY-MM-DD". */
export function businessDate(at: Date | string | number): string {
  const p = zonedParts(at);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** Today on the business's calendar, "YYYY-MM-DD". */
export const businessTodayISO = () => businessDate(new Date());

/** `4:30 PM` on the business's clock. */
export function businessClock(at: Date | string | number): string {
  const { hour, minute } = zonedParts(at);
  return `${hour % 12 || 12}:${pad(minute)} ${hour >= 12 ? 'PM' : 'AM'}`;
}

/**
 * "Now" as a WALL CLOCK: a local Date whose fields read the business's current
 * time. Use it wherever existing code did `new Date()` to mean "now / today" for
 * pickers, calendars and date ranges.
 */
export function businessNow(): Date {
  const p = zonedParts(new Date());
  return new Date(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

/** A moment shown as a WALL CLOCK (for seeding a picker from an API value). */
export function momentToWall(at: Date | string | number): Date {
  const p = zonedParts(at);
  return new Date(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

function offsetMs(at: Date): number {
  const p = zonedParts(at);
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return wall - Math.floor(at.getTime() / 1000) * 1000;
}

/**
 * The real moment a WALL CLOCK names, e.g. a picker's 5:00 PM on 4 Dec →
 * 22:00Z for Toronto. Checked twice so a time beside a daylight-saving change
 * lands on the right side of it.
 */
export function wallToMoment(wall: Date): Date {
  const w = Date.UTC(
    wall.getFullYear(),
    wall.getMonth(),
    wall.getDate(),
    wall.getHours(),
    wall.getMinutes(),
    wall.getSeconds(),
    wall.getMilliseconds(),
  );
  let t = w - offsetMs(new Date(w));
  const again = w - offsetMs(new Date(t));
  if (again !== t) t = again;
  return new Date(t);
}

/**
 * `toLocaleString`, but in the business zone. Pass the same options the call
 * site used to pass; `timeZone` is forced.
 */
export function formatInZone(
  at: Date | string | number,
  options: Intl.DateTimeFormatOptions = {},
  locales?: Intl.LocalesArgument,
): string {
  return toDate(at).toLocaleString(locales, { ...options, timeZone: zone });
}
