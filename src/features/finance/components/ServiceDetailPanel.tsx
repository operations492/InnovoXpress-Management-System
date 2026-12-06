/**
 * Edits one additional service. Name and visibility only — the price belongs to a
 * client's rate plan, not to the catalogue entry.
 *
 * The parent remounts this via `key` when the selection changes, so state can
 * initialise straight from props with no syncing effect.
 */
import { useState } from 'react';
import { Button, Icon, Input, Switch } from '@/ui';
import { cn } from '@/lib/utils';
import type { AdditionalService, AdditionalServicePatch } from '@/domain/services';

type Mode = 'empty' | 'edit';

interface ServiceDetailPanelProps {
  service: AdditionalService | null;
  mode: Mode;
  onSubmit: (patch: AdditionalServicePatch) => void;
  onDelete: () => void;
}

export function ServiceDetailPanel({
  service,
  mode,
  onSubmit,
  onDelete,
}: ServiceDetailPanelProps) {
  const [name, setName] = useState(service?.name ?? '');
  const [active, setActive] = useState(service?.active ?? true);
  // Held as strings so an empty box stays empty rather than becoming 0.
  const [rate, setRate] = useState(service?.defaultRate == null ? '' : String(service.defaultRate));
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  if (mode === 'empty' || !service) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <span className="grid size-11 place-items-center rounded-full bg-muted text-muted-foreground">
          <Icon name="receipt" size={20} />
        </span>
        <p className="text-sm text-muted-foreground">
          Select a service to edit it, or add a new one.
        </p>
      </div>
    );
  }

  const valid = name.trim().length > 0;
  const save = () => {
    if (!valid) return;
    onSubmit({
      name: name.trim(),
      active,
      // Empty means "no standard price" — it has to be set on each rate card.
      defaultRate: rate.trim() === '' ? null : Number(rate),
    });
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2.5 border-b bg-accent px-4 py-3">
        <span className="shrink-0 rounded-md bg-primary px-2 py-1 font-mono text-[10px] font-semibold uppercase tracking-wide text-primary-foreground">
          Charge
        </span>
        <h2 className="min-w-0 flex-1 truncate font-display text-[15px] font-bold tracking-tight text-foreground">
          {name.trim() || 'Untitled service'}
        </h2>
        <span
          className={cn(
            'shrink-0 font-mono text-[10px] uppercase tracking-wide',
            active ? 'text-primary' : 'text-muted-foreground',
          )}
        >
          {active ? 'Active' : 'Hidden'}
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-auto p-4">
        <div className="flex flex-col gap-4">
          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">
              Name<span className="text-primary"> *</span>
            </span>
            <Input
              placeholder="e.g. Lift Gate"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">Default rate ($)</span>
            <Input
              type="number"
              min="0"
              step="0.01"
              placeholder="None"
              value={rate}
              onChange={(e) => setRate(e.target.value)}
            />
            <span className="text-[11px] text-muted-foreground">
              What this charge is normally worth. A rate card can charge one customer something
              else; leaving it empty means it must be priced on every card.
            </span>
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-md border border-border bg-muted/40 px-3 py-2.5">
            <span className="flex min-w-0 flex-col">
              <span className="text-sm font-medium text-foreground">Active</span>
              <span className="text-xs text-muted-foreground">
                Hidden services stay on old orders but leave the pickers.
              </span>
            </span>
            <Switch checked={active} onChange={(e) => setActive(e.target.checked)} />
          </label>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t bg-muted/40 px-4 py-3 lg:flex-nowrap">
        {confirmingDelete ? (
          <>
            <span className="basis-full text-xs text-muted-foreground sm:basis-auto">Delete this service?</span>
            <Button variant="ghost" size="sm" onClick={() => setConfirmingDelete(false)}>
              Keep
            </Button>
            <Button variant="danger" size="sm" onClick={onDelete}>
              Delete
            </Button>
          </>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            leadingIcon={<Icon name="trash" size={14} />}
            onClick={() => setConfirmingDelete(true)}
          >
            Delete
          </Button>
        )}
        <div className="flex-1" />
        <Button variant="primary" size="sm" onClick={save} disabled={!valid}>
          Save changes
        </Button>
      </div>
    </div>
  );
}
