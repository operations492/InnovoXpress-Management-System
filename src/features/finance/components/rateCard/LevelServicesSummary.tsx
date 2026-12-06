/**
 * What one service level on a card has added, read-only: "Lift Gate — $25.00",
 * and for the After Hour Charge which times it uses. Changes go through the
 * level's Additional Services menu, never through this list.
 */
import type { AfterHoursDto, CardLevelServiceDto } from '@/lib/api';
import { describeHours, hasHours } from '../ServiceHoursModal';
import { money } from './rateValues';

/** "Standard times (Mon–Fri 18:00–09:00 · Sat–Sun all day)" or "Own times: …". */
export function timesText(own: AfterHoursDto | null, standard: AfterHoursDto): string {
  if (own) return `Own times: ${describeHours(own)}`;
  return hasHours(standard)
    ? `Standard times (${describeHours(standard)})`
    : 'Standard times (not set yet)';
}

export function LevelServicesSummary({
  levelName,
  services,
}: {
  levelName: string;
  services: CardLevelServiceDto[];
}) {
  if (services.length === 0) {
    return <p className="text-[11px] text-muted-foreground">No additional services yet.</p>;
  }
  return (
    <ul aria-label={`Additional services on ${levelName}`} className="flex flex-col gap-0.5">
      {services.map((s) => (
        <li key={s.id} className="min-w-0 break-words text-[11px] text-muted-foreground">
          <span className="text-foreground">{s.additionalService.name}</span> — {money(s.rate)}
          {s.additionalService.trigger === 'AFTER_HOURS' &&
            ` · ${timesText(s.hours, s.additionalService.hours)}`}
        </li>
      ))}
    </ul>
  );
}
