/**
 * "Reinstate & assign" — the answer to a single assign refused with
 * CANCELLATION_ON_FILE.
 *
 * The server refuses to give a driver an order the customer has cancelled
 * (the cancellation is a note in the Ops Log, not a status). A plain error
 * toast would leave the operator hunting for the Ops Log tab; this dialog shows
 * the server's own message, takes the reason the cancellation no longer stands,
 * withdraws it, and retries the same assign — one decision, one click.
 *
 * Mounted in app/providers.tsx above TasksProvider and AlertsProvider, so every
 * page that assigns through useTaskActions gets it. Outside the provider (unit
 * tests that render a page bare) the hook is a no-op rather than a throw.
 */
import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Modal, Textarea } from '@/ui';
import { ApiError, api } from '@/lib/api';
import { useToast } from '@/components/Toast';
import { opsLogKey } from '@/features/opsLog/useOpsLog';

/** The server's error code for an assign refused because a cancellation stands. */
export const CANCELLATION_ON_FILE = 'CANCELLATION_ON_FILE';

const MIN_REASON = 3;
const MAX_REASON = 500;

export interface ReinstateAssignArgs {
  consignmentId: string;
  driverId: string;
  /** The server's refusal, shown as-is ("Cancelled by customer 15:02 (Sara K) …"). */
  message: string;
}

export interface ReinstateAssignApi {
  prompt: (args: ReinstateAssignArgs) => void;
}

const NOOP: ReinstateAssignApi = { prompt: () => undefined };

const ReinstateAssignContext = createContext<ReinstateAssignApi>(NOOP);

export function useReinstateAssign(): ReinstateAssignApi {
  return useContext(ReinstateAssignContext);
}

function messageOf(e: unknown): string {
  if (e instanceof Error && e.message) return e.message;
  return 'Something went wrong';
}

export function ReinstateAssignProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const { flash } = useToast();
  const [pending, setPending] = useState<ReinstateAssignArgs | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const prompt = useCallback((args: ReinstateAssignArgs) => {
    setPending(args);
    setReason('');
    setError(null);
    setBusy(false);
  }, []);

  const value = useMemo<ReinstateAssignApi>(() => ({ prompt }), [prompt]);

  const close = () => {
    if (busy) return;
    setPending(null);
    setReason('');
    setError(null);
  };

  const trimmed = reason.trim();
  const canSubmit = !!pending && !busy && trimmed.length >= MIN_REASON;

  const submit = async () => {
    if (!pending || busy || trimmed.length < MIN_REASON) return;
    const { consignmentId, driverId } = pending;
    setBusy(true);
    setError(null);
    let withdrew = false;
    try {
      // Look the standing cancellation up fresh: the id is not in the refusal,
      // and someone may have reinstated it since. None standing → just retry.
      const log = await api.listOpsNotes(consignmentId);
      const standing = log.summary.cancellation;
      if (standing) {
        await api.withdrawOpsNote(consignmentId, standing.id, trimmed);
        withdrew = true;
      }
      // The same call the tasks store makes for a single order.
      await api.assignDriver(consignmentId, driverId);
      setPending(null);
      setReason('');
      flash(withdrew ? 'Cancellation withdrawn — driver assigned' : 'Driver assigned');
    } catch (e) {
      const code = e instanceof ApiError ? e.code : null;
      const text = messageOf(e);
      setError(
        withdrew && code !== CANCELLATION_ON_FILE
          ? `The cancellation was withdrawn, but the assign failed: ${text}`
          : text,
      );
    } finally {
      setBusy(false);
      // Settle either way: a withdraw may have landed even if the assign did not.
      void qc.invalidateQueries({ queryKey: ['consignments'] });
      void qc.invalidateQueries({ queryKey: ['drivers'] });
      void qc.invalidateQueries({ queryKey: opsLogKey(consignmentId) });
    }
  };

  return (
    <ReinstateAssignContext.Provider value={value}>
      {children}
      <Modal
        open={pending !== null}
        onClose={close}
        title="Cancelled by customer"
        width={480}
        footer={
          <>
            <Button variant="utility" size="sm" onClick={close} disabled={busy}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" onClick={() => void submit()} disabled={!canSubmit}>
              {busy ? 'Working…' : 'Reinstate & assign'}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3 text-[13.5px] leading-relaxed text-body">
          <div className="rounded-lg border border-danger/30 bg-danger/5 px-3 py-2 text-[12.5px] text-danger">
            {pending?.message}
          </div>
          <p className="text-[12.5px] text-muted-foreground">
            Reinstating withdraws the cancellation in the Ops Log, signed with your name and the
            reason below, then assigns the driver.
          </p>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-muted-foreground">Why is the order going ahead?</span>
            <Textarea
              autoFocus
              rows={3}
              maxLength={MAX_REASON}
              value={reason}
              disabled={busy}
              placeholder="e.g. Customer called back — delivery still wanted"
              onChange={(e) => setReason(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  void submit();
                }
              }}
            />
            <span className="text-[11.5px] text-muted-foreground">
              At least {MIN_REASON} characters · {MAX_REASON - reason.length} left
            </span>
          </label>
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-danger/30 bg-danger/5 px-3 py-2 text-[12.5px] text-danger"
            >
              {error}
            </div>
          )}
        </div>
      </Modal>
    </ReinstateAssignContext.Provider>
  );
}
