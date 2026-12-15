import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Button, Modal, StatusChip } from '@/ui';
import { cn } from '@/lib/utils';
import { changeStatusOptions, STATUS_META } from '@/domain/status';
import type { TaskStatus } from '@/domain/status';
import type { Task } from '@/domain/types';

interface ChangeStatusModalProps {
  open: boolean;
  onClose: () => void;
  task: Task | null;
  onSave: (status: TaskStatus) => void;
  /**
   * Passed by the page only for ASSIGNED orders. Detaching the driver is an
   * ASSIGNMENT edge, not a MANUAL one, so changeStatusOptions never offers it;
   * this adds it as one more choice that Save routes to its own callback.
   */
  unassign?: { driverName: string | null; onUnassign: () => void | Promise<void> };
}

/** Lower-case on purpose: it can never collide with a TaskStatus value. */
type Choice = TaskStatus | 'unassign';

export function ChangeStatusModal({ open, onClose, task, onSave, unassign }: ChangeStatusModalProps) {
  // Null until seeded: the options are forward-only, so the order's CURRENT
  // status is never among them — seeding with it would leave nothing selected.
  const [choice, setChoice] = useState<Choice | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A boolean, not the object: the page builds `unassign` inline, so depending
  // on it would re-seed the choice on every render and undo the operator's pick.
  const canUnassign = !!unassign;

  useEffect(() => {
    if (open && task) {
      const [first] = changeStatusOptions(task.status);
      // A forward step stays the default; removing the driver is never preselected
      // unless it is the only thing on offer.
      setChoice(first ?? (canUnassign ? 'unassign' : null));
    }
  }, [open, task, canUnassign]);

  useEffect(() => {
    if (open) setError(null);
  }, [open]);

  if (!task) return null;
  // Driven by where the order is now, not by whether a driver is attached.
  const options = changeStatusOptions(task.status);

  const save = async () => {
    if (!choice || busy) return;
    if (choice !== 'unassign') {
      onSave(choice);
      return;
    }
    if (!unassign) return;
    setBusy(true);
    setError(null);
    try {
      await unassign.onUnassign();
      onClose();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Could not remove the driver. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Change Status"
      width={480}
      footer={
        <>
          <Button variant="utility" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" disabled={!choice || busy} onClick={() => void save()}>
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-1.5">
        {options.length === 0 && !unassign && (
          <p className="rounded-md bg-muted px-3 py-2.5 text-xs text-muted-foreground">
            {task.status === 'AT_PICKUP' || task.status === 'AT_DELIVERY'
              ? 'The next step needs a photo and signature from the driver, so it cannot be set here.'
              : task.status === 'DELIVERED'
                ? 'This consignment is complete.'
                : 'Attach a driver before moving this consignment along.'}
          </p>
        )}
        {options.map((s) => (
          <ChoiceRow key={s} selected={choice === s} disabled={busy} onSelect={() => setChoice(s)}>
            {/* Phones stack the chip over its description so the text is not squeezed to a sliver. */}
            <span className="flex min-w-0 flex-1 flex-col items-start gap-1 sm:flex-row sm:items-center sm:gap-3">
              <StatusChip status={s} />
              <span className="min-w-0 text-xs text-muted-foreground">{STATUS_META[s]?.description ?? ''}</span>
            </span>
          </ChoiceRow>
        ))}
        {unassign && (
          <ChoiceRow selected={choice === 'unassign'} disabled={busy} onSelect={() => setChoice('unassign')}>
            <span className="flex min-w-0 flex-1 flex-col items-start gap-1">
              <span className="flex min-w-0 flex-col items-start gap-1 sm:flex-row sm:items-center sm:gap-2">
                <StatusChip status="UNASSIGNED" />
                <span className="min-w-0 text-xs text-foreground">
                  — remove {unassign.driverName ?? 'the driver'} from this order
                </span>
              </span>
              <span className="text-xs text-muted-foreground">The driver is told the job was removed.</span>
            </span>
          </ChoiceRow>
        )}
        {error && (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2.5 text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

/** One radio-style row of the list; the forward steps and "remove the driver" share it. */
function ChoiceRow({
  selected,
  disabled,
  onSelect,
  children,
}: {
  selected: boolean;
  disabled?: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      disabled={disabled}
      className={cn(
        'ix-reset-btn flex items-start gap-3 rounded-md border p-3 text-left transition-colors sm:items-center sm:p-2.5',
        selected ? 'border-primary bg-accent' : 'border-border hover:bg-muted',
        disabled && 'cursor-not-allowed opacity-60',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'mt-1 grid size-3.5 shrink-0 place-items-center rounded-full border-2 sm:mt-0',
          selected ? 'border-primary' : 'border-input',
        )}
      >
        {selected && <span className="size-1.5 rounded-full bg-primary" />}
      </span>
      {children}
    </button>
  );
}
