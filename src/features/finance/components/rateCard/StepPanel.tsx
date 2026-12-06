/**
 * The building blocks of the rate card editor's four columns: the panel, a
 * selectable row, the "add from catalogue" dropdown, a quiet note and a quiet
 * link. Presentational only — no data, no state.
 */
import type { ReactNode } from 'react';
import { Select } from '@/ui';
import { cn } from '@/lib/utils';

export function Step({
  n,
  title,
  action,
  footer,
  children,
}: {
  n: number;
  title: string;
  action?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex min-h-[160px] flex-col overflow-hidden rounded-xl border bg-card md:min-h-[320px]">
      <div className="flex items-center gap-2 border-b bg-muted px-3 py-2.5">
        <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">
          Step {n}
        </span>
        <h2 className="flex-1 truncate text-sm font-medium text-foreground">{title}</h2>
        {action}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">{children}</div>
      {footer && <div className="flex flex-col gap-2 border-t bg-muted/30 px-3 py-2">{footer}</div>}
    </section>
  );
}

export function Row({
  label,
  selected,
  meta,
  badges,
  actions,
  onClick,
}: {
  label: string;
  selected: boolean;
  meta?: ReactNode;
  badges?: ReactNode;
  actions?: ReactNode;
  onClick: () => void;
}) {
  return (
    <div
      className={cn(
        'flex w-full items-center gap-1 border-b border-l-2 last:border-b-0',
        selected ? 'border-l-primary bg-accent' : 'border-l-transparent hover:bg-muted',
      )}
    >
      <button
        type="button"
        aria-pressed={selected}
        onClick={onClick}
        className="flex min-w-0 flex-1 flex-col items-start gap-0.5 px-3 py-2.5 text-left"
      >
        <span className="flex w-full min-w-0 items-center gap-2">
          <span
            className={cn(
              'min-w-0 flex-1 truncate text-sm font-medium',
              selected ? 'text-primary' : 'text-foreground',
            )}
          >
            {label}
          </span>
          {badges}
        </span>
        {meta && <span className="font-mono text-[10px] text-muted-foreground">{meta}</span>}
      </button>
      {actions && <div className="flex shrink-0 items-center gap-1 pr-2">{actions}</div>}
    </div>
  );
}

/** A dropdown of catalogue entries not on the card yet. Hidden when there are none. */
export function AddRow({
  label,
  options,
  onPick,
}: {
  label: string;
  options: Array<{ id: string; name: string }>;
  onPick: (id: string) => void;
}) {
  if (options.length === 0) return null;
  return (
    <Select
      placeholder={label}
      value=""
      options={options.map((o) => ({ value: o.id, label: o.name }))}
      onChange={(e) => {
        if (e.target.value) onPick(e.target.value);
      }}
    />
  );
}

export function Note({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-3 py-6 text-center text-[11px] text-muted-foreground">
      {children}
    </div>
  );
}

export function TextLink({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="self-start font-mono text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline max-sm:min-h-9"
    >
      {children}
    </button>
  );
}
