import { cn } from '@/lib/utils';
import type { WaitBasisDto } from '@/lib/api';

const mins = (m: number | null) => (m == null ? '—' : `${m} min`);

/**
 * Which stop a job's waiting time is billed at.
 *
 * Both stops' waits are shown so the choice is made with the numbers in view;
 * the highlighted one is what the invoice charges. Drop-off is the default.
 * The server owns the rule (locked once the invoice is approved); disabling
 * here is presentation.
 */
export function WaitBasisSwitch({
  value,
  pickupMinutes,
  deliveryMinutes,
  disabled = false,
  disabledReason,
  onChange,
  className,
}: {
  value: WaitBasisDto;
  pickupMinutes: number | null;
  deliveryMinutes: number | null;
  disabled?: boolean;
  disabledReason?: string;
  onChange: (next: WaitBasisDto) => void;
  className?: string;
}) {
  const option = (basis: WaitBasisDto, label: string, m: number | null) => {
    const on = value === basis;
    return (
      <button
        type="button"
        role="radio"
        aria-checked={on}
        disabled={disabled}
        onClick={(e) => {
          e.stopPropagation();
          if (!on) onChange(basis);
        }}
        className={cn(
          // Taller below md only, so a thumb can hit it; desktop is unchanged.
          'whitespace-nowrap rounded px-1.5 py-0.5 font-mono text-[10px] transition-colors max-md:min-h-9',
          on
            ? 'bg-primary/10 font-semibold text-primary ring-1 ring-primary/40'
            : 'text-muted-foreground hover:bg-muted hover:text-foreground',
          disabled && 'cursor-not-allowed opacity-60 hover:bg-transparent',
        )}
      >
        {label} {mins(m)}
      </button>
    );
  };

  return (
    <span
      role="radiogroup"
      aria-label="Bill waiting at"
      title={disabled && disabledReason ? disabledReason : 'Which stop’s waiting time is billed'}
      // Wraps rather than overflows when its row is narrow (a phone, or the
      // description column of the job picker).
      className={cn('inline-flex max-w-full flex-wrap items-center gap-x-1 gap-y-0.5', className)}
    >
      <span className="whitespace-nowrap text-[10px] text-muted-foreground">Wait billed at</span>
      {option('PICKUP', 'Pickup', pickupMinutes)}
      {option('DELIVERY', 'Drop-off', deliveryMinutes)}
    </span>
  );
}
