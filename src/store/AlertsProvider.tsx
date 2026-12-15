import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/state/AuthProvider';
import { useToast } from '@/components/Toast';
import { ApiError, api } from '@/lib/api';
import { subscribeToAlerts } from '@/lib/alertsRealtime';
import {
  normalizeAlerts,
  popKey,
  wantsAttention,
  type AlertDto,
} from '@/domain/alerts';
import { AlertsContext, type AlertsValue, type Pop } from '@/store/alertsContext';
import { canAssignDriver, statusLabel } from '@/domain/status';
import type { TaskStatus } from '@/domain/status';
import { useTasksStore } from '@/store/TasksProvider';
import { useChatStore } from '@/store/ChatProvider';
import { useChatActions } from '@/features/chat/hooks/useChatActions';
import { useTask } from '@/features/tasks/hooks/useTasks';
import { useTaskActions } from '@/features/tasks/hooks/useTaskActions';
import { ViewTaskModal, type ViewTaskTab } from '@/features/tasks/components/ViewTaskModal';
import { DriverLocationModal } from '@/features/tasks/components/DriverLocationModal';
import { DriverAssignPopover } from '@/features/tasks/components/DriverAssignPopover';
import { AlertToasts } from '@/components/alerts/AlertToasts';

/**
 * Operator alerts (Phase 1).
 *
 * Mounted innermost in AppProviders so it can use the task, driver and chat
 * stores, and so its Realtime subscription survives route changes. Operators
 * and admins only: for anyone else it renders its children and nothing else.
 *
 * It owns three things:
 *  - the alerts query (GET /api/alerts), refreshed by `ops:alerts` events and a
 *    slow poll underneath, because Realtime delivery is best-effort;
 *  - which alerts have popped up (once per alert and re-announcement, never as
 *    a burst on sign-in or reload);
 *  - the existing windows an alert opens — the order view, the driver's live
 *    location and the assign picker — so they work from any page.
 */

export const ALERTS_KEY = ['alerts'] as const;

/** How many pop-ups may be on screen at once; the rest wait in the Alert Centre. */
export const MAX_POPS = 3;
const WARNING_POP_MS = 8_000;
const POLL_MS = 60_000;

/** How the hosted order view opens: on a given tab, else its usual first one. */
export interface OpenOrderOptions {
  tab?: ViewTaskTab;
}

export function AlertsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const isOps = user.role === 'operator' || user.role === 'admin';
  if (!isOps) return <>{children}</>;
  return <AlertsHost meId={user.id}>{children}</AlertsHost>;
}

function AlertsHost({ meId, children }: { meId: string; children: ReactNode }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const { flash } = useToast();
  const tasksStore = useTasksStore();
  const taskActions = useTaskActions();
  const { openDirect } = useChatActions();
  const { setActiveConversationId } = useChatStore();

  // --- data -----------------------------------------------------------------
  const query = useQuery({
    queryKey: ALERTS_KEY,
    queryFn: () => api.getAlerts(),
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: POLL_MS,
    staleTime: 10_000,
  });
  const payload = useMemo(() => normalizeAlerts(query.data), [query.data]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    // Coalesce a burst of events (a sweep that opens five alerts) into one refetch.
    const invalidate = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        void qc.invalidateQueries({ queryKey: ALERTS_KEY });
      }, 300);
    };
    const unsubscribe = subscribeToAlerts({ onChange: invalidate, onSubscribed: invalidate });
    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, [qc]);

  // --- clock ----------------------------------------------------------------
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setTick(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const offset = useMemo(
    () => (payload.meta ? Date.parse(payload.meta.serverNow) - Date.now() : 0),
    [payload.meta],
  );
  const nowMs = tick + offset;

  // --- pop-ups --------------------------------------------------------------
  const seen = useRef<Set<string> | null>(null);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const [pops, setPops] = useState<Pop[]>([]);

  const hidePop = useCallback((key: string) => {
    const t = timers.current.get(key);
    if (t) clearTimeout(t);
    timers.current.delete(key);
    setPops((prev) => prev.filter((p) => p.key !== key));
  }, []);

  useEffect(() => {
    if (!query.isSuccess) return;
    const active = payload.open.filter(wantsAttention);
    if (seen.current === null) {
      // First load after sign-in or reload: everything already open goes to the
      // Alert Centre quietly. Only what happens from now on pops up.
      seen.current = new Set(active.map(popKey));
      return;
    }
    const fresh = active.filter((a) => !seen.current!.has(popKey(a)));
    const activeKeys = new Set(active.map(popKey));
    for (const a of fresh) seen.current.add(popKey(a));
    setPops((prev) => {
      const kept = prev.filter((p) => activeKeys.has(p.key));
      const added = fresh.map((a) => ({ key: popKey(a), id: a.id, severity: a.severity }));
      return added.length || kept.length !== prev.length ? [...added, ...kept] : prev;
    });
    if (fresh.some((a) => a.severity === 'CRITICAL')) playAlertTone();
    for (const a of fresh) {
      if (a.severity !== 'WARNING') continue; // Critical stays until someone acts
      const key = popKey(a);
      timers.current.set(
        key,
        setTimeout(() => hidePop(key), WARNING_POP_MS),
      );
    }
  }, [query.isSuccess, payload, hidePop]);

  useEffect(() => {
    const map = timers.current;
    return () => {
      for (const t of map.values()) clearTimeout(t);
      map.clear();
    };
  }, []);

  const visiblePops = useMemo(() => {
    const byKey = new Map(payload.open.filter(wantsAttention).map((a) => [popKey(a), a]));
    return pops.filter((p) => byKey.has(p.key)).map((p) => ({ pop: p, alert: byKey.get(p.key)! }));
  }, [pops, payload.open]);

  // --- actions --------------------------------------------------------------
  const [busyId, setBusyId] = useState<string | null>(null);
  const run = useCallback(
    async (id: string, fn: () => Promise<unknown>) => {
      setBusyId(id);
      try {
        await fn();
        return true;
      } catch (err) {
        flash(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
        return false;
      } finally {
        setBusyId(null);
        void qc.invalidateQueries({ queryKey: ALERTS_KEY });
      }
    },
    [flash, qc],
  );

  const [centreOpen, setCentreOpen] = useState(false);
  const [viewId, setViewId] = useState<string | null>(null);
  const [viewTab, setViewTab] = useState<ViewTaskTab | undefined>(undefined);
  const closeView = useCallback(() => {
    setViewId(null);
    setViewTab(undefined);
  }, []);
  const [trackId, setTrackId] = useState<string | null>(null);
  const [assignId, setAssignId] = useState<string | null>(null);

  // An assign made from an alert re-checks at once, so the alert closes now
  // rather than on the next 30 s sweep.
  const checkAfterAssign = useRef<'idle' | 'waiting' | 'running'>('idle');
  useEffect(() => {
    if (checkAfterAssign.current === 'waiting' && tasksStore.assigning) checkAfterAssign.current = 'running';
    if (checkAfterAssign.current === 'running' && !tasksStore.assigning) {
      checkAfterAssign.current = 'idle';
      void api
        .checkAlerts()
        .catch(() => undefined)
        .finally(() => void qc.invalidateQueries({ queryKey: ALERTS_KEY }));
    }
  }, [tasksStore.assigning, qc]);

  const doAssign = useCallback(
    (driverId: string) => {
      if (!assignId) return;
      checkAfterAssign.current = 'waiting';
      // Through useTaskActions, not the bare store: a refusal must reach the
      // operator — CANCELLATION_ON_FILE opens the reinstate dialog, anything
      // else (an off-shift driver, say) shows a toast — not vanish silently.
      taskActions.assign([assignId], driverId);
      setAssignId(null);
    },
    [assignId, taskActions],
  );

  const openChat = useCallback(
    async (a: AlertDto) => {
      const userId = a.driver?.userId;
      if (!userId) {
        flash(`${a.driver?.name ?? 'This driver'} has no app login, so there is no chat.`);
        return;
      }
      const conversation = await openDirect(userId);
      if (!conversation) return; // openDirect already explained why
      setCentreOpen(false);
      setActiveConversationId(conversation.id);
      navigate('/chat');
    },
    [flash, navigate, openDirect, setActiveConversationId],
  );

  const value = useMemo<AlertsValue>(
    () => ({
      open: payload.open,
      resolvedToday: payload.resolvedToday,
      meta: payload.meta,
      loaded: query.isSuccess,
      failed: query.isError,
      nowMs,
      meId,
      busyId,
      pops: visiblePops.slice(0, MAX_POPS),
      morePops: Math.max(0, visiblePops.length - MAX_POPS),
      hidePop,
      centreOpen,
      setCentreOpen,
      claim: (a) => run(a.id, () => api.claimAlert(a.id)),
      snooze: (a, minutes) => run(a.id, () => api.snoozeAlert(a.id, minutes)),
      dismiss: (a, reason) => run(a.id, () => api.dismissAlert(a.id, reason)),
      // The optional second argument picks the tab (the task card's "Ops Log").
      // Every existing caller passes only the id and gets the usual first tab.
      openOrder: (id: string, opts?: OpenOrderOptions) => {
        setCentreOpen(false);
        setViewTab(opts?.tab);
        setViewId(id);
      },
      openLiveLocation: (id) => {
        setCentreOpen(false);
        setTrackId(id);
      },
      openAssign: (id) => {
        setCentreOpen(false);
        setAssignId(id);
      },
      openChat,
    }),
    [payload, query.isSuccess, query.isError, nowMs, meId, busyId, visiblePops, hidePop, centreOpen, run, openChat],
  );

  return (
    <AlertsContext.Provider value={value}>
      {children}
      <AlertToasts />
      {viewId && (
        <HostedView
          // A different tab asked for while it is open starts the view afresh on it.
          key={viewTab ?? 'default'}
          id={viewId}
          tab={viewTab}
          onClose={closeView}
          onTrack={(id) => setTrackId(id)}
          onEdit={(id) => {
            closeView();
            // The edit card lives on the Consignments page; it opens it from this state.
            // Already on that page: keep its tab and filters (they live in the search string).
            navigate(
              { pathname: '/tasks', search: location.pathname === '/tasks' ? location.search : '' },
              { state: { editTaskId: id } },
            );
          }}
        />
      )}
      {trackId && <HostedTrack id={trackId} onClose={() => setTrackId(null)} />}
      {assignId && (
        <HostedAssign
          id={assignId}
          onClose={() => setAssignId(null)}
          onAssign={doAssign}
          pending={tasksStore.assigning}
        />
      )}
    </AlertsContext.Provider>
  );
}

/* The existing windows, mounted only while one is open so nothing loads before. */

function HostedView(props: {
  id: string;
  tab?: ViewTaskTab;
  onClose: () => void;
  onTrack: (id: string) => void;
  onEdit: (id: string) => void;
}) {
  const task = useTask(props.id);
  return (
    <ViewTaskModal
      open
      task={task}
      initialTab={props.tab}
      onClose={props.onClose}
      onTrack={props.onTrack}
      onEdit={props.onEdit}
    />
  );
}

function HostedTrack({ id, onClose }: { id: string; onClose: () => void }) {
  const task = useTask(id);
  return <DriverLocationModal open task={task} onClose={onClose} />;
}

function HostedAssign(props: {
  id: string;
  onClose: () => void;
  onAssign: (driverId: string) => void;
  pending: boolean;
}) {
  const task = useTask(props.id);
  const locked =
    task && !canAssignDriver(task.status as TaskStatus)
      ? `This order is ${statusLabel(task.status)} — its driver can't be changed now.`
      : null;
  return (
    <DriverAssignPopover
      open
      onClose={props.onClose}
      taskCount={1}
      consignmentId={props.id}
      currentDriverId={task?.driverId || null}
      onAssign={props.onAssign}
      pending={props.pending}
      lockedReason={locked}
    />
  );
}

/** A short two-note chime for a Critical pop-up. One tab plays it, not every open tab. */
function playAlertTone() {
  try {
    const KEY = 'innovo.alerts.toneAt';
    const now = Date.now();
    if (now - Number(window.localStorage.getItem(KEY) ?? 0) < 2_000) return;
    window.localStorage.setItem(KEY, String(now));
    const Ctx =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [880, 660].forEach((freq, i) => {
      const start = ctx.currentTime + i * 0.18;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.17);
    });
    setTimeout(() => void ctx.close(), 600);
  } catch {
    // Sound is a nicety; a blocked or missing audio device changes nothing else.
  }
}
