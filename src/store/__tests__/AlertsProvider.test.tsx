import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppProviders } from '@/app/providers';
import { TopNav } from '@/components/TopNav/TopNav';
import { queryClient } from '@/lib/queryClient';
import type { AlertDto } from '@/domain/alerts';

/*
 * The pop-up rule, end to end through the real providers: nothing pops on
 * sign-in (catch-up goes to the Alert Centre quietly), a new alert pops, and
 * the pop-up leaves on its own once a colleague says "I'm on it".
 */

const NOW = new Date().toISOString();

function alert(p: Partial<AlertDto>): AlertDto {
  return {
    id: 'a1',
    rule: 'NEEDS_DRIVER',
    severity: 'WARNING',
    status: 'OPEN',
    openedAt: NOW,
    notifiedAt: NOW,
    snoozedUntil: null,
    claimedBy: null,
    claimedAt: null,
    resolvedAt: null,
    resolution: null,
    resolutionNote: null,
    resolvedBy: null,
    lateMinutes: null,
    order: {
      id: 'c1',
      orderNo: 'DRZ-20261212-0012',
      status: 'UNASSIGNED',
      clientName: 'Daraz',
      pickupAfter: new Date(Date.now() + 45 * 60_000).toISOString(),
      pickupBefore: new Date(Date.now() + 75 * 60_000).toISOString(),
      deliverBefore: new Date(Date.now() + 240 * 60_000).toISOString(),
    },
    orders: [],
    driver: null,
    facts: { silenceSince: null, lastPositionAt: null },
    ...p,
  };
}

let open: AlertDto[] = [];
const body = () => ({
  data: { open, resolvedToday: [] },
  meta: { serverNow: new Date().toISOString(), lastRunAt: new Date().toISOString(), checkerStale: false, intervalSeconds: 30 },
});

let baseFetch: typeof fetch;
beforeEach(() => {
  baseFetch = globalThis.fetch;
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes('/api/alerts')) {
        return Promise.resolve(
          new Response(JSON.stringify(body()), { status: 200, headers: { 'Content-Type': 'application/json' } }),
        );
      }
      return baseFetch(input, init);
    }),
  );
});
afterEach(() => {
  vi.stubGlobal('fetch', baseFetch);
});

const refresh = () => queryClient.invalidateQueries({ queryKey: ['alerts'] });

describe('AlertsProvider', () => {
  it('stays quiet on sign-in, pops new alerts, and drops a pop-up once someone claims it', async () => {
    open = [alert({})];
    render(
      <AppProviders>
        <TopNav />
      </AppProviders>,
    );

    // Catch-up: counted on the bell, no pop-up burst.
    expect(await screen.findByRole('button', { name: 'Alerts, 1 open' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();

    // Something new happens: it pops up.
    open = [
      alert({}),
      alert({
        id: 'a2',
        rule: 'LATE_PICKUP',
        severity: 'CRITICAL',
        notifiedAt: new Date().toISOString(),
        driver: { id: 'd1', name: 'Hamza Khan', userId: 'u9' },
      }),
    ];
    await refresh();
    const pop = await screen.findByRole('alert', { name: 'Late for pickup' });
    expect(within(pop).getByText('DRZ-20261212-0012')).toBeInTheDocument();
    expect(within(pop).getByRole('button', { name: /I'm on it/ })).toBeInTheDocument();
    expect(within(pop).getByRole('button', { name: /Live location/ })).toBeInTheDocument();
    expect(within(pop).queryByRole('button', { name: /Call/ })).toBeNull();

    // A colleague takes it: the pop-up leaves everyone else's screen.
    open = [alert({}), { ...open[1], status: 'CLAIMED', claimedBy: { id: 'u2', name: 'Sara' } }];
    await refresh();
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());

    // …and the Alert Centre says who has it.
    await userEvent.click(screen.getByRole('button', { name: 'Alerts, 2 open' }));
    expect(await screen.findByText('Sara is handling this')).toBeInTheDocument();
  });
});
