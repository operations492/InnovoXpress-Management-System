import { Icon } from '@/ui';
import { useAlerts } from '@/store/alertsContext';
import { AlertCard } from './AlertCard';

/**
 * Pop-ups, bottom right. At most three; the rest are counted in a pill that
 * opens the Alert Centre. A pop-up disappears by itself once the alert is
 * claimed, snoozed or resolved by anyone — it is derived from the alert list.
 */
export function AlertToasts() {
  const ctx = useAlerts();
  if (!ctx || (ctx.pops.length === 0 && ctx.morePops === 0)) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-4 right-4 flex w-[384px] max-w-[calc(100vw-32px)] flex-col gap-2.5"
      // Above Leaflet's panes (≤ 700); below the @/ui Popover (1100) so the
      // Alert Centre, when opened, sits on top.
      style={{ zIndex: 1000 }}
    >
      {ctx.pops.map(({ alert, pop }) => (
        <div key={pop.key} className="pointer-events-auto">
          <AlertCard alert={alert} ctx={ctx} variant="toast" onClose={() => ctx.hidePop(pop.key)} />
        </div>
      ))}
      {ctx.morePops > 0 && (
        <button
          type="button"
          onClick={() => ctx.setCentreOpen(true)}
          className="pointer-events-auto inline-flex items-center gap-1.5 self-end rounded-full bg-foreground px-3 py-1.5 text-xs font-semibold text-background shadow-md"
        >
          <Icon name="bell" size={13} />+{ctx.morePops} more in Alerts
        </button>
      )}
    </div>
  );
}
