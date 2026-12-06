import { cn } from '@/lib/utils';

/*
 * One job's waiting, as the invoice bills it. Read-only.
 *
 * Waiting is billed on the pickup wait and the delivery wait added together,
 * with the rate card's free minutes taken off once — so 60 min at pickup and
 * 40 at delivery is 100 min, and with 50 free, 50 are charged. Every number
 * that goes into that sum is shown, so nobody has to redo it to answer a
 * customer's query.
 *
 * `freeMinutes` is null when no rate card priced the job: there is then no
 * rule to say what is free or charged, and the breakdown says so rather than
 * printing a zero that would read as a decision.
 */

export interface WaitBreakdownProps {
  pickupMinutes: number | null;
  deliveryMinutes: number | null;
  /** Pickup and delivery combined. */
  totalMinutes: number | null;
  /** Null when no rate card priced the job. */
  freeMinutes: number | null;
  chargedMinutes: number | null;
  /**
   * False for a job listed but not priced yet: free and charged minutes are
   * only worked out by pricing, so they are left off rather than shown as
   * "no rate card". Defaults to true.
   */
  priced?: boolean;
  className?: string;
}

const mins = (n: number | null) => (n == null ? '—' : `${n} min`);

/**
 * Pickup and delivery added together, for a job listed before it is priced —
 * once priced, use the server's `waitMinutes`. A stop with no recorded wait
 * adds nothing; with neither known the total is unknown too.
 */
export function combinedWait(pickup: number | null, delivery: number | null): number | null {
  if (pickup == null && delivery == null) return null;
  return (pickup ?? 0) + (delivery ?? 0);
}

export function WaitBreakdown({
  pickupMinutes,
  deliveryMinutes,
  totalMinutes,
  freeMinutes,
  chargedMinutes,
  priced = true,
  className,
}: WaitBreakdownProps) {
  const rated = freeMinutes != null || chargedMinutes != null;

  const parts: Array<{ key: string; label: string; value: string; strong?: boolean }> = [
    { key: 'pickup', label: 'Pickup', value: mins(pickupMinutes) },
    { key: 'delivery', label: 'Delivery', value: mins(deliveryMinutes) },
    { key: 'total', label: 'Total', value: mins(totalMinutes) },
  ];
  if (priced && freeMinutes != null) {
    parts.push({ key: 'free', label: 'Free', value: mins(freeMinutes) });
  }
  if (priced && rated) {
    parts.push({ key: 'charged', label: 'Charged', value: mins(chargedMinutes), strong: true });
  }

  return (
    <div role="group" aria-label="Waiting" className={cn('text-[11px]', className)}>
      <p
        aria-hidden
        className="font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground"
      >
        Waiting
      </p>
      <dl className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
        {parts.map((p, i) => (
          <div key={p.key} className="flex items-baseline gap-1">
            {i > 0 && (
              <span aria-hidden className="text-muted-foreground">
                ·
              </span>
            )}
            <dt className="text-muted-foreground">{p.label}</dt>
            <dd className={cn('font-mono', p.strong && 'font-semibold')}>{p.value}</dd>
          </div>
        ))}
      </dl>
      {priced && !rated && (
        <p className="mt-0.5 text-[10px] text-muted-foreground">Not charged (no rate card)</p>
      )}
    </div>
  );
}
