import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { RouteDto, RouteOptimiseDto, RouteStopDto } from '@/lib/api';
import { RoutePanel } from '../sidebar/RoutePanel';

/**
 * Route planning v2 in the DRIVERS tab: the Draft / Sent header, the Send button
 * that exists only for a draft, and the delivered-progress line.
 *
 * The send / remove mutations are mocked at the hook, so this renders RoutePanel
 * alone — no query client, no map.
 */

const { sendMutate, removeMutate, recalculateMutate } = vi.hoisted(() => ({
  sendMutate: vi.fn(),
  removeMutate: vi.fn(),
  recalculateMutate: vi.fn(),
}));

vi.mock('../hooks/usePlannedRoute', () => ({
  useRouteActions: () => ({
    send: { mutate: sendMutate, isPending: false },
    removeStop: { mutate: removeMutate, isPending: false },
    recalculate: { mutate: recalculateMutate, isPending: false },
    unassignBulk: { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false },
  }),
}));

function stop(seq: number, overrides: Partial<RouteStopDto> = {}): RouteStopDto {
  return {
    seq,
    consignmentId: `c${seq}`,
    orderNo: `DRZ-20261215-000${seq}`,
    status: 'ASSIGNED',
    priority: 'NORMAL',
    receiverName: `Receiver ${seq}`,
    receiverLine1: `${seq} King St W`,
    receiverProvince: 'ON',
    receiverCity: 'Toronto',
    pickupAfter: '2026-12-15T14:00:00.000Z',
    pickupBefore: '2026-12-15T15:00:00.000Z',
    deliverAfter: '2026-12-15T16:00:00.000Z',
    deliverBefore: '2026-12-15T18:00:00.000Z',
    lat: 43.64 + seq / 100,
    lng: -79.38,
    issues: [],
    ...overrides,
  };
}

function route(overrides: Partial<RouteDto> = {}): RouteDto {
  return {
    id: 'route-1',
    driver: { id: 'd1', name: 'Ali Raza', code: 'DRV-01', mapColorIndex: 0 },
    status: 'ACTIVE',
    version: 3,
    start: { lat: 43.6, lng: -79.4, label: 'Depot' },
    end: null,
    sequenceSource: 'OPTIMISED',
    optimisedAt: '2026-12-15T13:00:00.000Z',
    createdAt: '2026-12-15T13:00:00.000Z',
    stops: [
      stop(1, { issues: ['delivered'], status: 'DELIVERED' }),
      stop(2, { issues: ['delivered'], status: 'DELIVERED' }),
      stop(3),
      stop(4),
      stop(5),
    ],
    points: [],
    distanceM: 12_400,
    durationS: 1_800,
    geometryError: null,
    needsReview: false,
    trafficAware: true,
    progress: { delivered: 2, total: 5 },
    nextSeq: 3,
    sent: null,
    changedSinceSent: false,
    ...overrides,
  };
}

function renderPanel(r: RouteDto, proposal: RouteOptimiseDto | null = null) {
  return render(
    <RoutePanel
      route={r}
      proposal={proposal}
      busy={false}
      error={null}
      onReorder={vi.fn()}
      onOptimise={vi.fn()}
      onApplyProposal={vi.fn()}
      onDismissProposal={vi.fn()}
      onClear={vi.fn()}
      onOpenTask={vi.fn()}
    />,
  );
}

describe('RoutePanel — route planning v2', () => {
  beforeEach(() => {
    sendMutate.mockReset();
    removeMutate.mockReset();
    recalculateMutate.mockReset();
  });

  it('shows a draft with a Send to driver button that sends this route', async () => {
    renderPanel(route({ sent: null }));

    expect(screen.getByTestId('route-sent-state')).toHaveTextContent('DRAFT — not sent');
    const send = screen.getByRole('button', { name: /send to driver/i });

    await userEvent.click(send);
    expect(sendMutate).toHaveBeenCalledTimes(1);
    expect(sendMutate.mock.calls[0][0]).toBe('route-1');
  });

  it('shows Sent and no Send button once the route has been sent', () => {
    renderPanel(route({ sent: { at: '2026-12-15T14:30:00.000Z', version: 3 } }));

    const state = screen.getByTestId('route-sent-state');
    expect(state).toHaveTextContent(/^Sent /);
    expect(state).not.toHaveTextContent('DRAFT');
    expect(screen.queryByRole('button', { name: /send to driver/i })).not.toBeInTheDocument();
  });

  it('shows delivered progress from route.progress', () => {
    renderPanel(route());

    // Picked up is counted from stops[].status (DELIVERED counts as picked up).
    expect(screen.getByTestId('route-progress')).toHaveTextContent(
      'Picked up 2 of 5 · Delivered 2 of 5',
    );
    const bar = screen.getByRole('progressbar', { name: 'Stops delivered' });
    expect(bar).toHaveAttribute('aria-valuenow', '2');
    expect(bar).toHaveAttribute('aria-valuemax', '5');
  });

  it('counts picked-up orders from the stop statuses', () => {
    renderPanel(
      route({
        stops: [
          stop(1, { issues: ['delivered'], status: 'DELIVERED' }),
          stop(2, { issues: ['delivered'], status: 'DELIVERED' }),
          stop(3, { status: 'EN_ROUTE_TO_DELIVERY' }),
          stop(4, { status: 'PICKED_UP' }),
          stop(5, { status: 'AT_PICKUP' }),
        ],
      }),
    );

    expect(screen.getByTestId('route-progress')).toHaveTextContent(
      'Picked up 4 of 5 · Delivered 2 of 5',
    );
  });

  it('marks the next stop', () => {
    renderPanel(route());

    expect(screen.getAllByText('Next')).toHaveLength(1);
    expect(screen.getAllByLabelText('Delivered')).toHaveLength(2);
  });

  it('flags an inaccurate route, and Recalculate re-measures this version', async () => {
    renderPanel(route({ accurate: false }));

    expect(screen.getByTestId('route-not-accurate')).toHaveTextContent('Route not accurate');
    await userEvent.click(screen.getByRole('button', { name: /recalculate/i }));
    expect(recalculateMutate).toHaveBeenCalledTimes(1);
    expect(recalculateMutate.mock.calls[0][0]).toEqual({ routeId: 'route-1', version: 3 });
  });

  it('does not flag a route the engine measured', () => {
    renderPanel(route({ accurate: true }));

    expect(screen.queryByTestId('route-not-accurate')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /recalculate/i })).not.toBeInTheDocument();
  });

  it('offers Resend to driver once a sent route has changed', async () => {
    renderPanel(
      route({ sent: { at: '2026-12-15T14:30:00.000Z', version: 2 }, changedSinceSent: true }),
    );

    const resend = screen.getByRole('button', { name: /resend to driver/i });
    await userEvent.click(resend);
    expect(sendMutate).toHaveBeenCalledTimes(1);
    expect(sendMutate.mock.calls[0][0]).toBe('route-1');
  });

  it('shows no Resend while the sent route is unchanged', () => {
    renderPanel(route({ sent: { at: '2026-12-15T14:30:00.000Z', version: 3 }, changedSinceSent: false }));

    expect(screen.queryByRole('button', { name: /resend to driver/i })).not.toBeInTheDocument();
  });

  it('shows a dash, never NaN or 0, when the optimiser could not measure the saving', () => {
    renderPanel(route(), {
      routeId: 'route-1',
      consignmentIds: ['c3', 'c5', 'c4'],
      version: 3,
      unchanged: false,
      current: { distanceM: null, durationS: null },
      proposed: { distanceM: null, durationS: null },
      saves: { distanceM: null, durationS: null },
    });

    const box = screen.getByTestId('route-proposal');
    expect(box).toHaveTextContent('—');
    expect(box).not.toHaveTextContent(/NaN|\b0 km|\b0 min/);
  });
});
