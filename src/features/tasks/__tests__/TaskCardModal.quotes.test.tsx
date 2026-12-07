import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '@/components/Toast';
import { defaultWindows } from '@/domain/schemas';
import { api } from '@/lib/api';
import { makeTask } from '@/test/factory';
import { TaskCardModal } from '../components/TaskCardModal';

/**
 * Saving an order can move it away from its saved quote, and the quotes payload
 * is where "Order changed since quote", the lock and the price log come from.
 * The cached copy must be dropped once the save lands — otherwise a reopen
 * inside the 30 s staleTime shows the pre-edit answer.
 */
vi.mock('@/lib/api', () => {
  class ApiError extends Error {
    status = 500;
    code = 'TEST';
  }
  const quotes = {
    consignmentId: 'c1',
    orderNo: 'DRZ-20260815-0001',
    status: 'ASSIGNED',
    locked: false,
    orderInputsKey: null,
    orderMissing: [],
    current: null,
    versions: [],
    sourceQuickQuote: null,
    changedSinceQuote: [],
    priceLog: [],
  };
  const known: Record<string, unknown> = {
    getOrderQuotes: vi.fn().mockResolvedValue(quotes),
    reference: vi.fn().mockResolvedValue({
      clients: [],
      drivers: [],
      statuses: [],
      priorities: [],
      taskTypes: [],
      serviceLevels: [],
    }),
  };
  // Anything else the form's fields ask for simply never answers.
  const api = new Proxy(known, {
    get: (target, key: string) => (target[key] ??= vi.fn(() => new Promise(() => {}))),
  });
  return { ApiError, api };
});

function renderModal(onSave: () => Promise<boolean>) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const w = defaultWindows();
  const task = makeTask({
    id: 'c1',
    status: 'ASSIGNED',
    pickupAfterFull: w.pickupAfter,
    pickupBeforeFull: w.pickupBefore,
    deliverAfterFull: w.deliverAfter,
    deliverBeforeFull: w.deliverBefore,
  });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <TaskCardModal open task={task} onClose={() => {}} onSave={onSave} onChangeStatus={() => {}} />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return client;
}

describe('TaskCardModal — cached quotes after an order save', () => {
  it('invalidates the order quotes once an unticked Save & Close lands', async () => {
    const getOrderQuotes = vi.mocked(api.getOrderQuotes);
    getOrderQuotes.mockClear();
    let finish!: (ok: boolean) => void;
    const onSave = vi.fn(() => new Promise<boolean>((resolve) => { finish = resolve; }));
    const client = renderModal(onSave);

    await waitFor(() => expect(getOrderQuotes).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'Save & Close' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));

    // Not before the order has actually saved: a refetch then would read the old order.
    expect(client.getQueryState(['consignment-quotes', 'c1'])?.isInvalidated).toBe(false);

    finish(true);
    await waitFor(() => expect(getOrderQuotes).toHaveBeenCalledTimes(2));
  });
});
