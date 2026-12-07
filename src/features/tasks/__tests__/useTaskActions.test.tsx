import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import { renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useTaskActions } from '../hooks/useTaskActions';
import type { TaskFormValues } from '@/domain/schemas';

/*
 * Saving an order must drop the cached copy of its quotes: the server works out
 * `changedSinceQuote` against the live order, so a copy fetched before the edit
 * would hide the "Order changed since quote" warning for up to the stale time.
 */

const update = vi.fn();
vi.mock('@/store/TasksProvider', () => ({
  useTasksStore: () => ({ update }),
}));
vi.mock('@/components/Toast', () => ({
  useToast: () => ({ flash: vi.fn() }),
}));

const KEY = ['consignment-quotes', 'c1'];

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
  qc.setQueryData(KEY, { current: null, versions: [], changedSinceQuote: [] });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useTaskActions(), { wrapper });
  return { qc, actions: result.current };
}

describe('useTaskActions.update', () => {
  // A block body: an arrow returning the mock would hand Vitest a teardown to call.
  beforeEach(() => {
    update.mockReset();
  });

  it('marks the order’s cached quotes stale once the save lands', async () => {
    update.mockResolvedValue(undefined);
    const { qc, actions } = setup();
    expect(qc.getQueryState(KEY)?.isInvalidated).toBe(false);

    await expect(actions.update('c1', {} as TaskFormValues, [])).resolves.toBe(true);

    expect(qc.getQueryState(KEY)?.isInvalidated).toBe(true);
  });

  it('leaves them alone when the save fails', async () => {
    update.mockRejectedValue(new Error('nope'));
    const { qc, actions } = setup();

    await expect(actions.update('c1', {} as TaskFormValues, [])).resolves.toBe(false);

    expect(qc.getQueryState(KEY)?.isInvalidated).toBe(false);
  });
});
