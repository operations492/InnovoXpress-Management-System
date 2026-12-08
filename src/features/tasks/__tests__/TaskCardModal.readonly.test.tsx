import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '@/components/Toast';
import { defaultWindows } from '@/domain/schemas';
import { statusLabel, type TaskStatus } from '@/domain/status';
import { makeTask } from '@/test/factory';
import { TaskCardModal } from '../components/TaskCardModal';

/**
 * Only UNASSIGNED and ASSIGNED orders can be edited — the backend answers any
 * other PUT with a 409. The card must say so up front instead of letting an
 * operator move a pin on an en-route order and only find out on Save.
 */
vi.mock('@/lib/api', () => {
  class ApiError extends Error {
    status = 500;
    code = 'TEST';
  }
  const known: Record<string, unknown> = {
    getOrderQuotes: vi.fn().mockResolvedValue({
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
    }),
    reference: vi.fn().mockResolvedValue({
      clients: [],
      drivers: [],
      statuses: [],
      priorities: [],
      taskTypes: [],
      serviceLevels: [],
    }),
  };
  // Anything else the form asks for (previewDistance included) never answers.
  const api = new Proxy(known, {
    get: (target, key: string) => (target[key] ??= vi.fn(() => new Promise(() => {}))),
  });
  return { ApiError, api };
});

function renderModal(status: TaskStatus) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const w = defaultWindows();
  const task = makeTask({
    id: 'c1',
    status,
    // Both ends pinned, as a real order is — the distance field may ask for a preview.
    dispatchLat: 43.59,
    dispatchLng: -79.64,
    destLat: 43.65,
    destLng: -79.38,
    billableDistanceKm: 27.41,
    pickupAfterFull: w.pickupAfter,
    pickupBeforeFull: w.pickupBefore,
    deliverAfterFull: w.deliverAfter,
    deliverBeforeFull: w.deliverBefore,
  });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <TaskCardModal open task={task} onClose={() => {}} onSave={vi.fn()} onChangeStatus={() => {}} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

const externalIdInput = () => screen.getByPlaceholderText('Leave blank to use the order number');

describe('TaskCardModal — read-only once the order has moved', () => {
  it('opens an en-route order read-only: notice, no Save & Close, disabled inputs', () => {
    renderModal('EN_ROUTE_TO_PICKUP');

    const notice = screen.getByText(/this order can no longer be edited/i);
    expect(notice.textContent).toContain(statusLabel('EN_ROUTE_TO_PICKUP'));
    expect(screen.queryByRole('button', { name: 'Save & Close' })).toBeNull();
    expect(screen.queryByText('Save this quote with the order')).toBeNull();
    expect(externalIdInput()).toBeDisabled();

    // Printing and status changes still live here.
    // (the modal's own × is also named Close, hence "all").
    for (const close of screen.getAllByRole('button', { name: 'Close' })) expect(close).toBeEnabled();
    expect(screen.getByRole('button', { name: 'More' })).toBeEnabled();
  });

  it('leaves an assigned order editable exactly as before', () => {
    renderModal('ASSIGNED');

    expect(screen.queryByText(/this order can no longer be edited/i)).toBeNull();
    expect(screen.getByRole('button', { name: 'Save & Close' })).toBeInTheDocument();
    expect(externalIdInput()).toBeEnabled();
  });
});
