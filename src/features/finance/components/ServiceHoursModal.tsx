/**
 * After-hours times for the system-added charge.
 *
 * The fields hold the AFTER-HOURS range itself — the times the charge applies —
 * not the ordinary working day. A range may run overnight (22:00–08:00): its
 * start is after hours and its end is not, so 22:00 is charged and 08:00 is not.
 *
 * Two ranges rather than one, because a Saturday is not a Tuesday. The weekend
 * can also be after hours all day, and then it has no range at all.
 *
 * Leaving a range empty is a real answer, not a missing one: in the catalogue
 * it means the charge never applies on those days; on a rate card it means
 * "use the standard times". Both ends go together — half a range cannot say
 * when after hours stops, and the server rejects it.
 */
import { useState } from 'react';
import { Button, Input, Modal, Switch } from '@/ui';
import type { AdditionalService } from '@/domain/services';
import type { AfterHoursDto } from '@/lib/api';

export const EMPTY_HOURS: AfterHoursDto = {
  weekdayFrom: null,
  weekdayTo: null,
  weekendFrom: null,
  weekendTo: null,
  weekendAllDay: false,
};

/** Fills anything missing, so a partial value from the server never reads as `undefined`. */
const normalise = (h: Partial<AfterHoursDto> | null | undefined): AfterHoursDto => ({
  weekdayFrom: h?.weekdayFrom ?? null,
  weekdayTo: h?.weekdayTo ?? null,
  weekendFrom: h?.weekendFrom ?? null,
  weekendTo: h?.weekendTo ?? null,
  weekendAllDay: h?.weekendAllDay ?? false,
});

export const sameHours = (a: AfterHoursDto, b: AfterHoursDto): boolean =>
  a.weekdayFrom === b.weekdayFrom &&
  a.weekdayTo === b.weekdayTo &&
  a.weekendFrom === b.weekendFrom &&
  a.weekendTo === b.weekendTo &&
  a.weekendAllDay === b.weekendAllDay;

/** True when anything at all is set — on a card, false means "use the standard times". */
export function hasHours(h: AfterHoursDto): boolean {
  return (
    h.weekendAllDay ||
    h.weekdayFrom !== null ||
    h.weekdayTo !== null ||
    h.weekendFrom !== null ||
    h.weekendTo !== null
  );
}

/** One line of plain English for lists, e.g. "Mon–Fri 22:00–08:00 · Sat–Sun all day". */
export function describeHours(h: AfterHoursDto): string {
  const span = (from: string | null, to: string | null) => (from && to ? `${from}–${to}` : 'not set');
  const weekend = h.weekendAllDay ? 'all day' : span(h.weekendFrom, h.weekendTo);
  return `Mon–Fri ${span(h.weekdayFrom, h.weekdayTo)} · Sat–Sun ${weekend}`;
}


/** An empty time input reads as "", which the API spells null. */
const clean = (v: string) => (v.trim() === '' ? null : v);

/**
 * Why these times cannot be saved, or null. Shared with the rate card's own
 * times. A range that crosses midnight is fine; one that starts where it ends
 * covers nothing and is refused.
 */
export function hoursProblem(h: AfterHoursDto): string | null {
  if (h.weekendAllDay && (h.weekendFrom !== null || h.weekendTo !== null)) {
    return 'Saturday and Sunday are after hours all day, so clear the weekend times.';
  }
  const pairs: Array<[string, string | null, string | null]> = [
    ['Monday to Friday', h.weekdayFrom, h.weekdayTo],
    ['Saturday and Sunday', h.weekendFrom, h.weekendTo],
  ];
  for (const [which, from, to] of pairs) {
    if ((from === null) !== (to === null)) {
      return `Give both ends of the ${which} range, or clear both.`;
    }
    if (from !== null && from === to) {
      return `The ${which} range starts and ends at the same time, so it covers nothing.`;
    }
  }
  return null;
}

/** "22:00" → "10 pm"; "00:00" → "midnight"; "12:00" → "noon". */
function clock(t: string): string {
  const [hh, mm] = t.split(':').map(Number);
  if (hh === 0 && mm === 0) return 'midnight';
  if (hh === 12 && mm === 0) return 'noon';
  const suffix = hh < 12 ? 'am' : 'pm';
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return mm === 0 ? `${h12} ${suffix}` : `${h12}:${String(mm).padStart(2, '0')} ${suffix}`;
}

/** A spoken reading of a range, so an overnight one is unmistakable. Null when incomplete. */
function rangeHint(from: string | null, to: string | null): string | null {
  if (!from || !to || from === to) return null;
  // "HH:MM" compares correctly as text, so no parsing is needed to spot midnight.
  if (from < to) return `${clock(from)} to ${clock(to)}`;
  if (to.startsWith('00:00')) return `${clock(from)} to midnight`;
  return `${clock(from)} to ${clock(to)} ${to < '12:00' ? 'the next morning' : 'the next day'}`;
}

interface RangeProps {
  /** Names the inputs for assistive tech, e.g. "Monday to Friday from". */
  label: string;
  from: string | null;
  to: string | null;
  onChange: (from: string | null, to: string | null) => void;
  disabled?: boolean;
}

/** One From/To pair with its live reading underneath. */
function Range({ label, from, to, onChange, disabled = false }: RangeProps) {
  const hint = rangeHint(from, to);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex min-w-0 items-center gap-1.5 sm:gap-2 [&>*]:min-w-0">
        <span className="shrink-0 text-[11px] text-muted-foreground">From</span>
        <Input
          type="time"
          aria-label={`${label} from`}
          value={from ?? ''}
          disabled={disabled}
          onChange={(e) => onChange(clean(e.target.value), to)}
        />
        <span className="shrink-0 text-[11px] text-muted-foreground">To</span>
        <Input
          type="time"
          aria-label={`${label} to`}
          value={to ?? ''}
          disabled={disabled}
          onChange={(e) => onChange(from, clean(e.target.value))}
        />
      </div>
      <p className="min-h-4 text-[11px] text-muted-foreground" aria-live="polite">
        {hint ?? ''}
      </p>
    </div>
  );
}

/** The two after-hours ranges, edited together. Shared by the catalogue and the rate card. */
export function AfterHoursFields({
  value,
  onChange,
  disabled = false,
}: {
  value: AfterHoursDto;
  onChange: (next: AfterHoursDto) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">Monday to Friday</span>
        <Range
          label="Monday to Friday"
          from={value.weekdayFrom}
          to={value.weekdayTo}
          disabled={disabled}
          onChange={(weekdayFrom, weekdayTo) => onChange({ ...value, weekdayFrom, weekdayTo })}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted-foreground">Saturday and Sunday</span>
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-foreground">
            <Switch
              checked={value.weekendAllDay}
              disabled={disabled}
              onChange={(e) => {
                const allDay = e.target.checked;
                // All day leaves no range to keep, so it is cleared rather than hidden.
                onChange(
                  allDay
                    ? { ...value, weekendAllDay: true, weekendFrom: null, weekendTo: null }
                    : { ...value, weekendAllDay: false },
                );
              }}
            />
            All day
          </label>
        </div>
        {value.weekendAllDay ? (
          <p className="text-[11px] text-muted-foreground">Every hour of Saturday and Sunday is after hours.</p>
        ) : (
          <Range
            label="Saturday and Sunday"
            from={value.weekendFrom}
            to={value.weekendTo}
            disabled={disabled}
            onChange={(weekendFrom, weekendTo) => onChange({ ...value, weekendFrom, weekendTo })}
          />
        )}
      </div>
    </div>
  );
}

/**
 * The catalogue's own after-hours times. Mounted only while open (the page
 * keys it by service), so every visit starts from the saved times and Cancel
 * simply throws the draft away.
 */
export function ServiceHoursModal({
  service,
  busy = false,
  onClose,
  onSave,
}: {
  service: AdditionalService;
  busy?: boolean;
  onClose: () => void;
  onSave: (hours: AfterHoursDto) => void;
}) {
  const [initial] = useState<AfterHoursDto>(() => normalise(service.hours));
  const [draft, setDraft] = useState<AfterHoursDto>(initial);

  const problem = hoursProblem(draft);
  const changed = !sameHours(draft, initial);

  return (
    <Modal
      open
      onClose={onClose}
      title={`${service.name} — after-hours times`}
      width={460}
      footer={
        <>
          <Button variant="utility" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={busy || problem !== null || !changed}
            onClick={() => onSave(draft)}
          >
            {busy ? 'Saving…' : 'Save times'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-xs text-muted-foreground">
          A pickup or delivery requested inside these times gets this charge. 22:00&ndash;08:00 runs
          overnight: 22:00 is charged, 08:00 is not. The system applies it on its own, so nobody
          ticks it on an order.
        </p>

        <AfterHoursFields value={draft} onChange={setDraft} disabled={busy} />

        {problem && (
          <p
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            {problem}
          </p>
        )}

        <p className="text-[11px] text-muted-foreground">
          Leave a range empty and this charge never applies on those days. A rate card can set its
          own times for one customer.
        </p>
      </div>
    </Modal>
  );
}
