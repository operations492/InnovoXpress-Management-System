import { describe, it, expect, vi, afterEach } from 'vitest';
import type { ReactNode } from 'react';
import { act, render, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { TasksProvider, useTasksStore } from '../TasksProvider';
import { DispatchRealtimeProvider } from '../DispatchRealtimeProvider';

/*
 * An order's quotes carry `locked` and `changedSinceQuote`, both worked out by
 * the server from the live order. A status change or a realtime change to the
 * order must therefore drop the cached copy, or a reopen inside the stale time
 * shows an unlocked editor and no "Order changed since quote" warning.
 */

type Handlers = { onChange: (c: { id: string; op: 'upsert' }) => void; onSubscribed: () => void };
let handlers: Handlers | null = null;
vi.mock('@/lib/mapRealtime', () => ({
  subscribeToDispatch: (h: Handlers) => {
    handlers = h;
    return () => {};
  },
}));
vi.mock('@/state/AuthProvider', () => ({
  useAuth: () => ({ user: { role: 'operator' } }),
}));

const C1 = ['consignment-quotes', 'c1'];
const C2 = ['consignment-quotes', 'c2'];

function client() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
  qc.setQueryData(C1, { locked: false, changedSinceQuote: [] });
  qc.setQueryData(C2, { locked: false, changedSinceQuote: [] });
  return qc;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  handlers = null;
});

describe('TasksProvider.changeStatus', () => {
  it('marks that order’s cached quotes stale once the status change lands', async () => {
    vi.spyOn(api, 'listConsignments').mockResolvedValue({ data: [] } as never);
    vi.spyOn(api, 'reference').mockResolvedValue({ clients: [], serviceLevels: [] } as never);
    const change = vi.spyOn(api, 'changeStatus').mockResolvedValue({} as never);
    const qc = client();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>
        <TasksProvider>{children}</TasksProvider>
      </QueryClientProvider>
    );
    const { result } = renderHook(() => useTasksStore(), { wrapper });

    await act(() => result.current.changeStatus('c1', 'EN_ROUTE_TO_PICKUP'));

    await waitFor(() => expect(qc.getQueryState(C1)?.isInvalidated).toBe(true));
    expect(change).toHaveBeenCalledWith('c1', 'EN_ROUTE_TO_PICKUP');
    expect(qc.getQueryState(C2)?.isInvalidated).toBe(false);
  });
});

describe('DispatchRealtimeProvider', () => {
  function Watcher({ fn }: { fn: () => Promise<unknown> }) {
    useQuery({ queryKey: C1, queryFn: fn });
    return null;
  }

  it('marks a changed order’s quotes stale without refetching an open view in place', async () => {
    const qc = client();
    const fn = vi.fn(async () => ({ locked: true, changedSinceQuote: [] }));
    render(
      <QueryClientProvider client={qc}>
        <DispatchRealtimeProvider>
          <Watcher fn={fn} />
        </DispatchRealtimeProvider>
      </QueryClientProvider>,
    );
    expect(handlers).not.toBeNull();

    vi.useFakeTimers();
    handlers!.onChange({ id: 'c1', op: 'upsert' });
    vi.advanceTimersByTime(600);
    vi.useRealTimers();
    await act(async () => {
      await Promise.resolve();
    });

    expect(qc.getQueryState(C1)?.isInvalidated).toBe(true);
    expect(qc.getQueryState(C2)?.isInvalidated).toBe(false);
    // Seeded data was fresh, so the open view never fetched — not on mount, not on the change.
    expect(fn).not.toHaveBeenCalled();
  });

  it('marks every order’s quotes stale after a (re)join', () => {
    const qc = client();
    render(
      <QueryClientProvider client={qc}>
        <DispatchRealtimeProvider>{null}</DispatchRealtimeProvider>
      </QueryClientProvider>,
    );

    act(() => handlers!.onSubscribed());

    expect(qc.getQueryState(C1)?.isInvalidated).toBe(true);
    expect(qc.getQueryState(C2)?.isInvalidated).toBe(true);
  });
});
