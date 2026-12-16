import { useEffect, useMemo, useState } from 'react';
import { Button, ConfirmDialog, Icon, StatusChip } from '@/ui';
import { cn } from '@/lib/utils';
import { formatInZone } from '@/domain/businessTime';
import type { TaskStatus } from '@/domain/status';
import { api } from '@/lib/api';
import type { RouteDto, RouteOptimiseDto, RouteStopDto } from '@/lib/api';
import { printDocument } from '@/lib/print';
import { useRouteActions } from '../hooks/usePlannedRoute';
import { routeStopState } from '../pins/pinIcon';

/**
 * A driver's planned run, in the DRIVERS tab.
 *
 * Stops are numbered and reorderable. Two ways to move one, on purpose: dragging is
 * what an operator reaches for, and the up/down buttons are what works with a
 * keyboard, on a touchpad, and when a list is long enough to need scrolling
 * mid-drag. Neither is a fallback for the other.
 *
 * Reordering is applied optimistically to the local list so the numbers move under
 * the cursor, then saved. Routing is metered, so a change (reorder, remove, an order
 * unassigned) costs no routing call: the server answers `accurate: false`, the line
 * is straight segments and the km/time are the ones from before the change. The
 * operator presses Recalculate (one call) when the order is settled — the honest
 * cost of the order they chose, even when that is worse than the optimiser's.
 *
 * A route starts as a DRAFT the driver cannot see. "Send to driver" publishes it.
 * Changes after that do NOT reach the phone on their own: the header says the driver
 * still has the sent version, and "Resend to driver" publishes the new one.
 */

interface RoutePanelProps {
  route: RouteDto;
  /** null while no proposal is on screen. */
  proposal: RouteOptimiseDto | null;
  busy: boolean;
  error: string | null;
  onReorder: (consignmentIds: string[]) => void;
  onOptimise: () => void;
  onApplyProposal: () => void;
  onDismissProposal: () => void;
  onClear: () => void;
  onOpenTask: (taskId: string) => void;
}

const ISSUE_LABEL: Record<RouteStopDto['issues'][number], string> = {
  delivered: 'Delivered',
  'out-of-order': 'Done out of order',
  reassigned: 'Moved to another driver',
  unassigned: 'No longer assigned',
  'address-moved': 'Address changed since planning',
};

/** The goods are on the van (or already handed over) from PICKED_UP onwards. */
const PICKED_UP_STATUSES: ReadonlySet<string> = new Set([
  'PICKED_UP',
  'EN_ROUTE_TO_DELIVERY',
  'AT_DELIVERY',
  'DELIVERED',
]);

export function RoutePanel({
  route,
  proposal,
  busy,
  error,
  onReorder,
  onOptimise,
  onApplyProposal,
  onDismissProposal,
  onClear,
  onOpenTask,
}: RoutePanelProps) {
  /** Local order, so dragging feels instant. Re-synced whenever the server answers. */
  const [order, setOrder] = useState<RouteStopDto[]>(route.stops);
  const [dragId, setDragId] = useState<string | null>(null);

  const actions = useRouteActions();
  /** Send / remove failures. Shown in the same place as the parent's route errors. */
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  /** Kept after closing so the dialog's text does not blank during its exit animation. */
  const [removeTarget, setRemoveTarget] = useState<RouteStopDto | null>(null);
  const [removeOpen, setRemoveOpen] = useState(false);

  useEffect(() => setOrder(route.stops), [route.stops]);
  useEffect(() => setActionError(null), [route.id]);
  // A newer error from the parent replaces a stale one of ours.
  useEffect(() => {
    if (error) setActionError(null);
  }, [error]);

  const working =
    busy || actions.send.isPending || actions.removeStop.isPending || actions.recalculate.isPending;
  const shownError = actionError ?? error;
  /** The line is straight segments and the totals predate the last change. */
  const stale = route.accurate === false;
  const changedSinceSent = Boolean(route.sent && route.changedSinceSent);
  const sentAt = route.sent
    ? formatInZone(route.sent.at, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : null;

  const move = (from: number, to: number) => {
    if (to < 0 || to >= order.length || from === to) return;
    const next = [...order];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setOrder(next);
    onReorder(next.map((s) => s.consignmentId));
  };

  const send = () => {
    setActionError(null);
    actions.send.mutate(route.id, {
      onError: (err) => setActionError((err as Error).message),
    });
  };

  const recalculate = () => {
    setActionError(null);
    actions.recalculate.mutate(
      { routeId: route.id, version: route.version },
      { onError: (err) => setActionError((err as Error).message) },
    );
  };

  /** Every piece label of the route, one PDF, in the route's stop order. */
  const printLabels = () => {
    setActionError(null);
    const ids = route.stops.map((s) => s.consignmentId);
    printDocument(() => api.routeLabelsPdf(ids), setActionError);
  };

  const askRemove = (stop: RouteStopDto) => {
    setRemoveTarget(stop);
    setRemoveOpen(true);
  };

  const confirmRemove = () => {
    if (!removeTarget) return;
    setActionError(null);
    actions.removeStop.mutate(
      { routeId: route.id, consignmentId: removeTarget.consignmentId, version: route.version },
      {
        onError: (err) => setActionError((err as Error).message),
        onSettled: () => setRemoveOpen(false),
      },
    );
  };

  const totals = useMemo(
    () => ({
      km: route.distanceM === null ? null : route.distanceM / 1000,
      mins: route.durationS === null ? null : Math.round(route.durationS / 60),
    }),
    [route.distanceM, route.durationS],
  );

  const progress = route.progress ?? null;
  const pickedUp = useMemo(
    () => route.stops.filter((s) => PICKED_UP_STATUSES.has(s.status)).length,
    [route.stops],
  );
  const progressPct =
    progress && progress.total > 0 ? Math.min(100, (progress.delivered / progress.total) * 100) : 0;

  return (
    <div className="flex min-h-0 flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-1">
        <div className="flex min-w-0 flex-col">
          <span className="text-xs font-semibold text-foreground">
            Planned route · {route.stops.length} stops
          </span>
          <span className="text-[11px] tabular-nums text-muted-foreground">
            <span data-testid="route-totals" className={cn(stale && 'opacity-60')}>
              {totals.km === null ? '—' : `${totals.km.toFixed(1)} km`}
              {totals.mins === null ? '' : ` · ${formatMins(totals.mins)}`}
              {stale && (totals.km !== null || totals.mins !== null) && ' (before changes)'}
            </span>
            {route.sequenceSource === 'MANUAL' && ' · your order'}
          </span>
          <span data-testid="route-sent-state" className="text-[11px]">
            {changedSinceSent ? (
              <span className="text-warning">
                Changed since sent — the driver still has the {sentAt} version
              </span>
            ) : route.sent ? (
              <span className="text-foreground">Sent {sentAt}</span>
            ) : (
              <span className="text-muted-foreground">DRAFT — not sent</span>
            )}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button variant="utility" size="sm" className="max-md:min-h-9" onClick={onOptimise} disabled={working}>
            <Icon name="refresh" size={13} />
            Re-optimise
          </Button>
          <Button
            variant="utility"
            size="sm"
            className="max-md:min-h-9"
            onClick={printLabels}
            disabled={working || route.stops.length === 0}
          >
            <Icon name="receipt" size={13} />
            Print labels
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="max-md:min-h-9 max-md:min-w-9"
            onClick={() => setConfirmClear(true)}
            disabled={working}
            title="Clear route"
          >
            <Icon name="trash" size={13} />
          </Button>
        </div>
      </div>

      {stale && (
        // Routing is metered, so a change never calls it on its own. The operator
        // decides when the order is settled enough to pay for an accurate line.
        <div
          data-testid="route-not-accurate"
          className="flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-md bg-warning/10 px-2.5 py-2"
        >
          <p className="min-w-0 flex-1 text-[11px] text-warning">
            Route not accurate — the order changed since it was calculated.
          </p>
          <Button
            variant="utility"
            size="sm"
            className="shrink-0 max-md:min-h-9"
            onClick={recalculate}
            disabled={working}
          >
            <Icon name="refresh" size={13} />
            {actions.recalculate.isPending ? 'Recalculating…' : 'Recalculate'}
          </Button>
        </div>
      )}

      {progress && (
        <div className="flex flex-col gap-1 px-1">
          <div
            role="progressbar"
            aria-label="Stops delivered"
            aria-valuemin={0}
            aria-valuemax={progress.total}
            aria-valuenow={progress.delivered}
            className="h-1.5 overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full rounded-full bg-success transition-[width]"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <span data-testid="route-progress" className="text-[10px] tabular-nums text-muted-foreground">
            {`Picked up ${pickedUp} of ${progress.total} · Delivered ${progress.delivered} of ${progress.total}`}
          </span>
        </div>
      )}

      {route.geometryError && (
        <p className="rounded-md bg-warning/5 px-2.5 py-2 text-[11px] text-warning">
          {route.geometryError}
        </p>
      )}

      {route.needsReview && (
        // A flag, never an action. Silently re-planning a driver's route mid-shift
        // is how they end up doubling back and stop trusting it.
        <p className="rounded-md bg-warning/5 px-2.5 py-2 text-[11px] text-warning">
          Some stops changed since this was planned — check the flagged rows below.
        </p>
      )}

      {shownError && (
        <p className="rounded-md bg-danger/5 px-2.5 py-2 text-[11px] text-danger">{shownError}</p>
      )}

      {proposal && (
        <div data-testid="route-proposal" className="rounded-md border bg-muted/40 px-2.5 py-2">
          {proposal.unchanged ? (
            <p className="text-[11px] text-muted-foreground">
              This is already the best order we can find.
            </p>
          ) : (
            <>
              <p className="text-[11px] text-foreground">
                A different order would save{' '}
                {/* Either figure may be null when the engine could not measure the
                    proposal: show a dash, never NaN or a made-up 0. */}
                <b className="tabular-nums">
                  {proposal.saves.durationS == null
                    ? '—'
                    : formatMins(Math.round(proposal.saves.durationS / 60))}
                </b>
                {proposal.saves.distanceM != null && proposal.saves.distanceM > 0 && (
                  <>
                    {' '}
                    and <b className="tabular-nums">{(proposal.saves.distanceM / 1000).toFixed(1)} km</b>
                  </>
                )}
                .
              </p>
              <div className="mt-2 flex flex-wrap gap-2 max-md:[&>button]:min-h-9">
                <Button variant="primary" size="sm" onClick={onApplyProposal} disabled={working}>
                  Apply
                </Button>
                <Button variant="ghost" size="sm" onClick={onDismissProposal}>
                  Keep mine
                </Button>
              </div>
            </>
          )}
          {proposal.unchanged && (
            <Button
              variant="ghost"
              size="sm"
              className="mt-1 max-md:min-h-9"
              onClick={onDismissProposal}
            >
              Close
            </Button>
          )}
        </div>
      )}

      <ol className="flex min-h-0 flex-col gap-0.5 overflow-y-auto">
        {order.map((stop, i) => {
          const look = routeStopState(stop, route.nextSeq);
          // 'delivered' is progress, shown by the tick. A done stop carries no
          // amber except the one note that is about it being done.
          const notes = stop.issues.filter(
            (issue) => issue !== 'delivered' && (!look.done || issue === 'out-of-order'),
          );
          return (
            <li
              key={stop.consignmentId}
              draggable={!working}
              onDragStart={() => setDragId(stop.consignmentId)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (!dragId) return;
                const from = order.findIndex((s) => s.consignmentId === dragId);
                setDragId(null);
                move(from, i);
              }}
              onDragEnd={() => setDragId(null)}
              className={cn(
                'group flex min-w-0 items-center gap-2 rounded-md border-l-[3px] bg-card px-2 py-1.5',
                look.done
                  ? 'border-l-border'
                  : look.flagged
                    ? 'border-l-[var(--status-warning)]'
                    : 'border-l-primary',
                look.next && 'border-l-[5px] bg-primary/5',
                dragId === stop.consignmentId && 'opacity-50',
              )}
            >
              {look.done ? (
                <span
                  className="grid size-5 shrink-0 place-items-center rounded-full bg-success text-white"
                  aria-label="Delivered"
                  title="Delivered"
                >
                  <Icon name="check" size={11} />
                </span>
              ) : (
                <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary text-[10px] font-bold text-white tabular-nums">
                  {i + 1}
                </span>
              )}

              <button
                type="button"
                onClick={() => onOpenTask(stop.consignmentId)}
                className="ix-reset-btn flex min-w-0 flex-1 flex-col text-left"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  {look.next && (
                    <span className="shrink-0 rounded bg-primary px-1 text-[9px] font-bold uppercase leading-[14px] tracking-wide text-white">
                      Next
                    </span>
                  )}
                  <span
                    className={cn(
                      'ix-clip min-w-0 text-[12px]',
                      look.done ? 'text-muted-foreground' : 'text-foreground',
                    )}
                  >
                    <b className="font-semibold">{stop.receiverName}</b>
                    {stop.receiverLine1 ? ` · ${stop.receiverLine1}` : ''}
                  </span>
                </span>
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="ix-clip min-w-0 text-[10px] text-muted-foreground">
                    {stop.orderNo}
                    {stop.receiverCity ? ` · ${stop.receiverCity}` : ''}
                  </span>
                  <StatusChip
                    status={stop.status as TaskStatus}
                    style={{ height: 16, gap: 4, paddingInline: 6, fontSize: 9.5, flexShrink: 0 }}
                  />
                </span>
                {notes.map((issue) => (
                  <span key={issue} className="ix-clip text-[10px] text-warning">
                    {ISSUE_LABEL[issue]}
                  </span>
                ))}
              </button>

              {!look.done && route.stops.length > 1 && (
                <span className="flex shrink-0 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 max-md:opacity-100">
                  <button
                    type="button"
                    title="Remove from route"
                    aria-label={`Remove ${stop.orderNo} from route`}
                    className="ix-reset-btn grid place-items-center rounded px-1 text-muted-foreground hover:text-danger disabled:opacity-30 max-md:min-h-9 max-md:min-w-9"
                    disabled={working}
                    onClick={() => askRemove(stop)}
                  >
                    <Icon name="x" size={12} />
                  </button>
                </span>
              )}

              {/* Keyboard and touch path. Drag alone would make this unusable with a
                  keyboard and awkward on a long, scrolling list. */}
              <span className="flex shrink-0 flex-col opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 max-md:flex-row max-md:gap-1 max-md:opacity-100">
                <button
                  type="button"
                  className="ix-reset-btn px-1 text-muted-foreground hover:text-foreground disabled:opacity-30 max-md:min-h-9 max-md:min-w-9"
                  aria-label={`Move ${stop.orderNo} up`}
                  disabled={i === 0 || working}
                  onClick={() => move(i, i - 1)}
                >
                  ▲
                </button>
                <button
                  type="button"
                  className="ix-reset-btn px-1 text-muted-foreground hover:text-foreground disabled:opacity-30 max-md:min-h-9 max-md:min-w-9"
                  aria-label={`Move ${stop.orderNo} down`}
                  disabled={i === order.length - 1 || working}
                  onClick={() => move(i, i + 1)}
                >
                  ▼
                </button>
              </span>
            </li>
          );
        })}
      </ol>

      {!route.sent && (
        // Until this is pressed the route is a draft the driver cannot see.
        <Button
          variant="primary"
          size="sm"
          className="w-full shrink-0 max-md:min-h-9"
          onClick={send}
          disabled={working}
        >
          <Icon name="send" size={13} />
          {actions.send.isPending ? 'Sending…' : 'Send to driver'}
        </Button>
      )}

      {changedSinceSent && (
        // Changes after sending stay here until the operator publishes them — the
        // phone keeps the sent version, so a half-finished edit never reaches a driver.
        <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1">
          <Button
            variant="primary"
            size="sm"
            className="min-w-[9rem] flex-1 max-md:min-h-9"
            onClick={send}
            disabled={working}
          >
            <Icon name="send" size={13} />
            {actions.send.isPending ? 'Sending…' : 'Resend to driver'}
          </Button>
          {stale && (
            <span className="min-w-0 text-[10px] text-muted-foreground">
              Tip: Recalculate first so your km/time are right.
            </span>
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirmClear}
        title="Clear route"
        body={
          route.sent
            ? 'Clear this route? The driver will be told it was cancelled.'
            : 'Clear this route?'
        }
        confirmLabel="Clear route"
        onConfirm={() => {
          setConfirmClear(false);
          onClear();
        }}
        onCancel={() => setConfirmClear(false)}
      />

      <ConfirmDialog
        open={removeOpen}
        title="Remove stop"
        body={`Remove ${removeTarget?.orderNo ?? 'this order'} from this route? The order stays assigned to the driver.`}
        confirmLabel="Remove"
        busy={actions.removeStop.isPending}
        onConfirm={confirmRemove}
        onCancel={() => setRemoveOpen(false)}
      />
    </div>
  );
}

function formatMins(mins: number): string {
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h} h` : `${h} h ${m}m`;
}
