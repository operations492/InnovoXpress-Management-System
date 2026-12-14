import { useState, type CSSProperties, type ReactNode } from 'react';
import { Button, Icon, StatusChip } from '@/ui';
import type { IconName } from '@/ui';
import type { TaskStatus } from '@/domain/status';
import { businessClock } from '@/domain/businessTime';
import {
  alertActions,
  alertSentence,
  alertTitle,
  durationText,
  minutesSince,
  resolutionText,
  windowText,
  type AlertDto,
  type AlertOrderDto,
} from '@/domain/alerts';
import type { AlertsValue } from '@/store/alertsContext';

/*
 * One alert, drawn the same way in a pop-up and in the Alert Centre — the look
 * operators saw in the mockup. Every button opens something that already
 * exists; the order number itself is the link to the order view.
 */

export const SEVERITY_STYLE = {
  CRITICAL: { stripe: '#DC2626', soft: '#FBEBEA', text: '#C6413B', label: 'Critical' },
  WARNING: { stripe: '#D97706', soft: '#FBF1DD', text: '#B26A00', label: 'Warning' },
} as const;

const RULE_ICON: Record<string, IconName> = {
  NEEDS_DRIVER: 'user',
  NOT_STARTED: 'truck',
  LATE_PICKUP: 'clock',
  LATE_DELIVERY: 'clock',
  DRIVER_SILENT: 'pin',
};

type Variant = 'toast' | 'row' | 'resolved';

export function AlertCard({
  alert: a,
  ctx,
  variant,
  onClose,
  onDismiss,
}: {
  alert: AlertDto;
  ctx: AlertsValue;
  variant: Variant;
  /** Toast only: hide this pop-up (the alert stays in the centre). */
  onClose?: () => void;
  /** Centre only: open the "dismiss with reason" window. */
  onDismiss?: (a: AlertDto) => void;
}) {
  const [snoozing, setSnoozing] = useState(false);
  const sev = SEVERITY_STYLE[a.severity] ?? SEVERITY_STYLE.WARNING;
  const busy = ctx.busyId === a.id;
  const mine = a.claimedBy?.id === ctx.meId;
  const age = minutesSince(a.notifiedAt, ctx.nowMs);
  const ageText = age < 1 ? 'just now' : `${durationText(age)} ago`;
  const resolved = variant === 'resolved';

  const wrap: CSSProperties =
    variant === 'toast'
      ? {
          position: 'relative',
          background: 'var(--card, #fff)',
          border: '1px solid #E6E6F0',
          borderRadius: 13,
          boxShadow: '0 12px 32px rgba(26,26,46,.16), 0 2px 6px rgba(26,26,46,.06)',
          overflow: 'hidden',
          paddingLeft: 4,
        }
      : { position: 'relative', paddingLeft: 4 };

  return (
    <div role={variant === 'toast' ? 'alert' : undefined} aria-label={alertTitle(a.rule)} style={wrap}>
      <span
        aria-hidden
        style={{
          position: 'absolute',
          left: 0,
          top: variant === 'toast' ? 0 : 10,
          bottom: variant === 'toast' ? 0 : 10,
          width: variant === 'toast' ? 4 : 3,
          borderRadius: variant === 'toast' ? 0 : 3,
          background: resolved ? '#16A34A' : sev.stripe,
        }}
      />
      <div className="flex items-start gap-2.5 px-3 pt-3">
        <span
          className="grid size-[30px] flex-none place-items-center rounded-lg"
          style={{ background: resolved ? '#EAF7EE' : sev.soft, color: resolved ? '#15803D' : sev.stripe }}
        >
          <Icon name={resolved ? 'check' : (RULE_ICON[a.rule] ?? 'bell')} size={16} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-bold leading-tight text-foreground">{alertTitle(a.rule)}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted-foreground">
            {!resolved && (
              <span
                className="rounded-full px-1.5 py-px text-[10px] font-bold uppercase tracking-wide"
                style={
                  a.severity === 'CRITICAL'
                    ? { background: sev.stripe, color: '#fff' }
                    : { background: sev.soft, color: sev.text }
                }
              >
                {sev.label}
              </span>
            )}
            <span>{resolved && a.resolvedAt ? `Resolved ${businessClock(a.resolvedAt)}` : ageText}</span>
            {variant === 'toast' && a.severity === 'CRITICAL' && <span>· stays until handled</span>}
            {a.status === 'SNOOZED' && a.snoozedUntil && <span>· snoozed until {businessClock(a.snoozedUntil)}</span>}
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            aria-label="Hide this pop-up"
            onClick={onClose}
            className="rounded-md p-1 text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <Icon name="x" size={14} />
          </button>
        )}
      </div>

      <div className="px-3 pl-[52px] pt-1.5 text-[13px] leading-snug text-foreground/85">
        {resolved ? <span className="font-medium">{resolutionText(a)}</span> : alertSentence(a, ctx.nowMs)}
        <Facts a={a} ctx={ctx} />
      </div>

      {!resolved && a.claimedBy && (
        <div className="px-3 pl-[52px] pt-2">
          <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[11.5px] font-semibold text-primary">
            <Icon name="check" size={12} />
            {mine ? "You're on it" : `${a.claimedBy.name} is handling this`}
          </span>
        </div>
      )}

      {!resolved && (
        <div className="flex flex-wrap items-center gap-1.5 px-3 pb-3 pl-[52px] pt-2.5">
          {snoozing ? (
            <>
              <span className="text-xs text-muted-foreground">Snooze for</span>
              {([15, 30, 60] as const).map((m) => (
                <Button
                  key={m}
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    setSnoozing(false);
                    void ctx.snooze(a, m);
                  }}
                >
                  {m === 60 ? '1 h' : `${m} min`}
                </Button>
              ))}
              <Button size="sm" variant="ghost" onClick={() => setSnoozing(false)}>
                Cancel
              </Button>
            </>
          ) : (
            <>
              {alertActions(a.rule).map((action) => (
                <ActionButton
                  key={action}
                  action={action}
                  a={a}
                  ctx={ctx}
                  busy={busy}
                  mine={mine}
                  onSnooze={() => setSnoozing(true)}
                />
              ))}
              {onDismiss && (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => onDismiss(a)}>
                  Dismiss…
                </Button>
              )}
            </>
          )}
        </div>
      )}
      {resolved && <div className="pb-3" />}
    </div>
  );
}

function ActionButton({
  action,
  a,
  ctx,
  busy,
  mine,
  onSnooze,
}: {
  action: ReturnType<typeof alertActions>[number];
  a: AlertDto;
  ctx: AlertsValue;
  busy: boolean;
  mine: boolean;
  onSnooze: () => void;
}) {
  const orderId = a.order?.id ?? null;
  const icon = (name: IconName) => <Icon name={name} size={13} />;
  switch (action) {
    case 'assign':
    case 'reassign':
      return (
        <Button
          size="sm"
          variant={action === 'assign' ? 'primary' : 'utility'}
          leadingIcon={icon(action === 'assign' ? 'user' : 'refresh')}
          disabled={!orderId}
          onClick={() => orderId && ctx.openAssign(orderId)}
        >
          {action === 'assign' ? 'Assign' : 'Reassign'}
        </Button>
      );
    case 'chat':
      return (
        <Button
          size="sm"
          leadingIcon={icon('message')}
          disabled={!a.driver?.userId}
          title={a.driver?.userId ? undefined : 'This driver has no app login'}
          onClick={() => void ctx.openChat(a)}
        >
          Chat
        </Button>
      );
    case 'liveLocation':
      return (
        <Button
          size="sm"
          leadingIcon={icon('navigation')}
          disabled={!orderId}
          onClick={() => orderId && ctx.openLiveLocation(orderId)}
        >
          Live location
        </Button>
      );
    case 'claim':
      if (a.claimedBy) return null; // the pill above already says who has it
      return (
        <Button
          size="sm"
          variant={a.rule === 'NEEDS_DRIVER' ? 'utility' : 'primary'}
          leadingIcon={icon('check')}
          disabled={busy || mine}
          onClick={() => void ctx.claim(a)}
        >
          I'm on it
        </Button>
      );
    case 'snooze':
      return (
        <Button size="sm" variant="ghost" leadingIcon={icon('clock')} disabled={busy} onClick={onSnooze}>
          Snooze
        </Button>
      );
    default:
      return null;
  }
}

function OrderLink({ order, ctx }: { order: AlertOrderDto; ctx: AlertsValue }) {
  return (
    <button
      type="button"
      onClick={() => ctx.openOrder(order.id)}
      className="font-mono text-[12.5px] font-medium text-primary underline decoration-primary/30 underline-offset-2 outline-none hover:decoration-primary focus-visible:ring-2 focus-visible:ring-ring/50"
      title="Open the order"
    >
      {order.orderNo}
    </button>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-foreground">{children}</dd>
    </>
  );
}

function Facts({ a, ctx }: { a: AlertDto; ctx: AlertsValue }) {
  const o = a.order;
  const silent = a.rule === 'DRIVER_SILENT';
  const orders = silent && a.orders.length ? a.orders.slice(0, 3) : o ? [o] : [];
  return (
    <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-2.5 gap-y-1 text-[12.5px]">
      {orders.map((ord, i) => (
        <Fact key={ord.id} label={i === 0 ? (orders.length > 1 ? 'Orders' : 'Order') : ''}>
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <OrderLink order={ord} ctx={ctx} />
            <span className="text-muted-foreground">· {ord.clientName}</span>
            {(silent || i === 0) && <StatusChip status={ord.status as TaskStatus} />}
          </span>
        </Fact>
      ))}
      {silent && a.orders.length > 3 && <Fact label="">+{a.orders.length - 3} more</Fact>}
      {a.driver && a.rule !== 'NEEDS_DRIVER' && <Fact label="Driver">{a.driver.name}</Fact>}
      {silent && (
        <Fact label="Last seen">
          {a.facts.lastPositionAt ? businessClock(a.facts.lastPositionAt) : 'No location received yet'}
        </Fact>
      )}
      {o && !silent && (a.rule === 'NEEDS_DRIVER' || a.rule === 'NOT_STARTED' || a.rule === 'LATE_PICKUP') && (
        <Fact label="Pickup">{windowText(o.pickupAfter, o.pickupBefore)}</Fact>
      )}
      {o && (a.rule === 'LATE_DELIVERY' || silent || a.rule === 'NEEDS_DRIVER') && (
        <Fact label="Deliver by">{businessClock(o.deliverBefore)}</Fact>
      )}
    </dl>
  );
}
