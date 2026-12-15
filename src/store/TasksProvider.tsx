/**
 * The consignment store, backed by the real API.
 *
 * The public shape is the fixture era's on purpose — every consumer (`useTasks`,
 * `useTaskActions`, the modals) kept working without edits — minus bulk update
 * and delete, which only ever had no-op bodies because the backend has neither.
 * What changed is underneath: a TanStack Query cache instead of a useReducer
 * over SEED_TASKS.
 *
 * Mutations do not hand-roll rollback. Each one invalidates the query on success
 * and lets the cache be the single source of truth; a failed write simply never
 * lands, so there is nothing to undo.
 */
import { createContext, useContext, useMemo } from 'react';
import type { ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { BulkUnassignResultDto } from '@/lib/api';
import type { Task, TaskItem } from '@/domain/types';
import type { TaskStatus } from '@/domain/status';
import type { TaskFormValues } from '@/domain/schemas';
import { detailToTask, summaryToTask, toConsignmentPayload } from '@/domain/mappers';
import type { SummaryRow } from '@/domain/mappers';

export const CONSIGNMENTS_KEY = ['consignments'] as const;
export const DRIVERS_KEY = ['drivers'] as const;
export const REFERENCE_KEY = ['reference'] as const;
/** An order's quotes are `[...CONSIGNMENT_QUOTES_KEY, id]`; the server derives `locked` from its status. */
export const CONSIGNMENT_QUOTES_KEY = ['consignment-quotes'] as const;

/** One page is plenty at this volume; filtering stays client-side in derive.ts. */
const PAGE_SIZE = 100;

/**
 * `Error.name` of a bulk assign that left some orders unassigned. Its message is
 * already the whole summary ("2 of 3 assigned. Not assigned: …"), so the toast
 * shows it as-is rather than prefixing "Could not assign".
 */
export const PARTIAL_ASSIGN_ERROR = 'PartialAssignError';

interface TasksStore {
  tasks: Task[];
  loading: boolean;
  error: Error | null;
  /** `onError` is optional and additive: existing callers keep their fire-and-forget call. */
  assign: (ids: string[], driverId: string, onError?: (error: unknown) => void) => void;
  unassign: (id: string) => void;
  /** Resolves with the server's per-order result; rejects only if the request itself fails. */
  unassignMany: (ids: string[]) => Promise<BulkUnassignResultDto>;
  changeStatus: (id: string, status: TaskStatus) => Promise<void>;
  create: (values: TaskFormValues, items: TaskItem[]) => Promise<Task>;
  update: (id: string, values: TaskFormValues, items: TaskItem[]) => Promise<Task>;
  assigning: boolean;
}

const TasksContext = createContext<TasksStore | null>(null);

export function TasksProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();

  const list = useQuery({
    queryKey: CONSIGNMENTS_KEY,
    queryFn: async () => {
      const res = await api.listConsignments({ pageSize: PAGE_SIZE, sort: 'createdAt', order: 'desc' });
      return (res.data as SummaryRow[]).map(summaryToTask);
    },
    // Live updates arrive through DispatchRealtimeProvider (Supabase Realtime).
    // Broadcast is best-effort, so this slow poll is the safety net, not the
    // mechanism; it pauses while the tab is hidden.
    refetchInterval: 90_000,
    refetchIntervalInBackground: false,
  });

  // Kept warm for the forms' customer list and service levels. The payload no
  // longer needs it: the customer travels as the id the picker chose.
  useQuery({
    queryKey: REFERENCE_KEY,
    queryFn: () => api.reference(),
    staleTime: 5 * 60_000, // clients and drivers barely change
  });

  /** Both caches: assigning changes an order AND a driver's load. */
  const invalidateAll = () => {
    void qc.invalidateQueries({ queryKey: CONSIGNMENTS_KEY });
    void qc.invalidateQueries({ queryKey: DRIVERS_KEY });
  };

  const assignM = useMutation({
    mutationFn: async ({ ids, driverId }: { ids: string[]; driverId: string }) => {
      const [first] = ids;
      if (ids.length === 1 && first) {
        await api.assignDriver(first, driverId);
        return;
      }
      // One request for the whole selection; the server assigns what it can and
      // names each order it refused, so a partial result is reported, not hidden.
      const res = await api.assignBulk(ids, driverId);
      if (res.failed.length > 0) {
        const assigned = res.assigned.length;
        const requested = assigned + res.failed.length;
        const misses = res.failed.map((f) => `${f.orderNo ?? f.id} (${f.message})`).join('; ');
        const err = new Error(`${assigned} of ${requested} assigned. Not assigned: ${misses}`);
        err.name = PARTIAL_ASSIGN_ERROR;
        throw err;
      }
    },
    // Settled, not success: a partial bulk assign throws yet still moved orders.
    onSettled: invalidateAll,
  });

  const unassignM = useMutation({
    mutationFn: (id: string) => api.unassignDriver(id),
    onSuccess: invalidateAll,
  });

  const unassignManyM = useMutation({
    mutationFn: (ids: string[]) => api.unassignBulk(ids),
    onSuccess: invalidateAll,
  });

  const statusM = useMutation({
    mutationFn: ({ id, status }: { id: string; status: TaskStatus }) =>
      api.changeStatus(id, status),
    onSuccess: (_dto, { id }) => {
      invalidateAll();
      // Its quotes carry `locked`, worked out from the status: a cached copy would
      // keep the editor open on an order that has started moving.
      void qc.invalidateQueries({ queryKey: [...CONSIGNMENT_QUOTES_KEY, id] });
    },
  });

  const createM = useMutation({
    mutationFn: ({ values, items }: { values: TaskFormValues; items: TaskItem[] }) =>
      api.createConsignment(toConsignmentPayload(values, items)),
    onSuccess: invalidateAll,
  });

  const updateM = useMutation({
    mutationFn: ({ id, values, items }: { id: string; values: TaskFormValues; items: TaskItem[] }) =>
      api.updateConsignment(id, toConsignmentPayload(values, items)),
    onSuccess: invalidateAll,
  });

  const value = useMemo<TasksStore>(
    () => ({
      tasks: list.data ?? [],
      loading: list.isLoading,
      error: (list.error as Error | null) ?? null,
      assigning: assignM.isPending || unassignM.isPending || unassignManyM.isPending,

      // One id keeps the single-order endpoint; a selection goes through
      // assign-bulk, and any order it refused rejects with a summary naming it.
      assign: (ids, driverId, onError) => {
        if (ids.length === 0) return;
        assignM.mutate({ ids, driverId }, { onError: (e) => onError?.(e) });
      },
      unassign: (id) => unassignM.mutate(id),
      unassignMany: (ids) => unassignManyM.mutateAsync(ids),
      changeStatus: async (id, status) => {
        await statusM.mutateAsync({ id, status });
      },

      create: async (values, items) => {
        const dto = await createM.mutateAsync({ values, items });
        return detailToTask(dto);
      },
      update: async (id, values, items) => {
        const dto = await updateM.mutateAsync({ id, values, items });
        return detailToTask(dto);
      },

      // There is no remove: deleting a consignment is not an API the backend
      // exposes — orders are operational history, not rows to remove.
    }),
    [list.data, list.isLoading, list.error, assignM, unassignM, unassignManyM, statusM, createM, updateM],
  );

  return <TasksContext.Provider value={value}>{children}</TasksContext.Provider>;
}

export function useTasksStore(): TasksStore {
  const ctx = useContext(TasksContext);
  if (!ctx) throw new Error('useTasksStore must be used within <TasksProvider>');
  return ctx;
}

/** Active customers (from /api/reference), for the customer picker's first list. */
export function useClients() {
  const { data } = useQuery({
    queryKey: REFERENCE_KEY,
    queryFn: () => api.reference(),
    staleTime: 5 * 60_000,
  });
  return data?.clients ?? [];
}

/** Active service levels in dropdown order, for the consignment form. */
export function useServiceLevels() {
  const { data } = useQuery({
    queryKey: REFERENCE_KEY,
    queryFn: () => api.reference(),
    staleTime: 5 * 60_000,
  });
  return data?.serviceLevels ?? [];
}
