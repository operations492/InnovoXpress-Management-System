import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Route, Routes } from 'react-router-dom';

import { ToastProvider } from '@/components/Toast';
import {
  api,
  type FreightItemDto,
  type RateCardDetailDto,
  type RouteRateDto,
  type ServiceLevelDto,
  type ZoneListDetailDto,
} from '@/lib/api';
import { RateCardEditorPage } from '../RateCardEditorPage';

/**
 * Removing a service level from a card. The tidy-up used to wait for the
 * refetch and then rebuild the URL from React Router's render-time params, so
 * a level picked while the request was out was silently deselected. These
 * cases pin down that the operator's newer choice survives the removal.
 *
 * BrowserRouter on jsdom's real history, not MemoryRouter: the page reads the
 * live URL from window.location, exactly as it does in the app.
 */

const CARD_ID = 'card-1';
const ZONE = { id: 'zone-yyz', name: 'YYZ Airport' };
const EXPEDITE = { id: 'lvl-expedite', name: 'Expedite' };
const TRUCK = { id: 'lvl-truck', name: '5 Ton Truck' };
const STAMP = '2026-01-01T00:00:00.000Z';

function rate(id: string, level: { id: string; name: string }, baseRate: number): RouteRateDto {
  return {
    id,
    serviceLevel: level,
    toZone: ZONE,
    baseRate,
    freeKm: 0,
    ratePerKm: 1,
    freeWaitMinutes: 0,
    waitRatePerMinute: 0,
    active: true,
    updatedAt: STAMP,
  };
}

const EXPEDITE_RATE = rate('r-expedite', EXPEDITE, 30);
const TRUCK_RATE = rate('r-truck', TRUCK, 42);

function cardWith(rates: RouteRateDto[]): RateCardDetailDto {
  return {
    id: CARD_ID,
    name: 'Daraz 2026',
    clients: [{ id: 'c1', name: 'Daraz' }],
    isGeneric: false,
    revision: 1,
    zoneList: { id: 'zl-1', name: 'GTA' },
    validFrom: STAMP,
    validTo: '2026-12-31T00:00:00.000Z',
    rates,
    services: [],
  } as unknown as RateCardDetailDto;
}

const ZONE_LIST = {
  id: 'zl-1',
  name: 'GTA',
  zones: [
    {
      id: ZONE.id,
      zoneListId: 'zl-1',
      name: ZONE.name,
      shortName: null,
      active: true,
      codeCount: 0,
      createdAt: STAMP,
      updatedAt: STAMP,
    },
  ],
} as unknown as ZoneListDetailDto;

const LEVELS: ServiceLevelDto[] = [EXPEDITE, TRUCK].map((l, i) => ({
  ...l,
  active: true,
  sortOrder: i + 1,
  usageCount: 0,
  createdAt: STAMP,
  updatedAt: STAMP,
}));

/** What GET /api/rate-cards/:id answers right now. */
let serverCard: RateCardDetailDto;

beforeEach(() => {
  serverCard = cardWith([EXPEDITE_RATE, TRUCK_RATE]);
  vi.spyOn(api, 'getRateCard').mockImplementation(async () => structuredClone(serverCard));
  vi.spyOn(api, 'getZoneList').mockResolvedValue(ZONE_LIST);
  vi.spyOn(api, 'listServiceLevels').mockResolvedValue(LEVELS);
  vi.spyOn(api, 'listFreightItems').mockResolvedValue([] as FreightItemDto[]);
  // Only the Additional Services dialog asks for this; kept off the network anyway.
  vi.spyOn(api, 'listAdditionalServices').mockResolvedValue([] as never);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

function renderEditor() {
  window.history.replaceState(
    null,
    '',
    `/finance/rate-cards/${CARD_ID}?sl=${EXPEDITE.id}&to=${ZONE.id}`,
  );
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/finance/rate-cards/:cardId" element={<RateCardEditorPage />} />
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
  return qc;
}

const levelRow = (name: string) => screen.queryByRole('button', { name: new RegExp(`^${name}`) });
const removeButton = (name: string) =>
  screen.getByRole('button', { name: `Remove ${name} from this card` }) as HTMLButtonElement;

async function confirmRemoval(name: string) {
  fireEvent.click(await screen.findByRole('button', { name: `Remove ${name} from this card` }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
}

describe('RateCardEditorPage — removing a service level', () => {
  it('keeps a level picked while the removal was in flight', async () => {
    let finishDelete!: () => void;
    const del = vi.spyOn(api, 'removeCardServiceLevel').mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishDelete = resolve;
        }),
    );

    const qc = renderEditor();
    await screen.findAllByText(/Base .*30/); // Expedite's zone, selected from the URL
    await confirmRemoval(EXPEDITE.name);
    await waitFor(() => expect(del).toHaveBeenCalledWith(CARD_ID, EXPEDITE.id));

    // While the DELETE is out: the row says so and is inert; the others are not.
    expect(await screen.findByText('Removing…')).toBeTruthy();
    expect(removeButton(EXPEDITE.name).disabled).toBe(true);
    expect(removeButton(TRUCK.name).disabled).toBe(false);

    // The operator moves on before the server answers.
    fireEvent.click(levelRow(TRUCK.name) as HTMLElement);
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('sl')).toBe(TRUCK.id));

    // The server answers, and the refetch will no longer include Expedite.
    serverCard = cardWith([TRUCK_RATE]);
    await act(async () => {
      finishDelete();
    });

    await waitFor(() => expect(levelRow(EXPEDITE.name)).toBeNull());
    // The background refetch lands too, and still leaves the new choice alone.
    await waitFor(() => expect(vi.mocked(api.getRateCard).mock.calls.length).toBeGreaterThanOrEqual(2));
    await waitFor(() => expect(qc.isFetching()).toBe(0));

    const live = new URLSearchParams(window.location.search);
    expect(live.get('sl')).toBe(TRUCK.id);
    expect(live.get('to')).toBe(ZONE.id);
    expect(screen.queryAllByText('Pick a service level first.')).toHaveLength(0);
    expect(screen.getAllByText(/Base .*42/).length).toBeGreaterThan(0);
    expect(screen.queryByText('Removing…')).toBeNull();
    expect(levelRow(TRUCK.name)?.getAttribute('aria-pressed')).toBe('true');
  });

  it('clears the selection when the removed level is still the one selected', async () => {
    vi.spyOn(api, 'removeCardServiceLevel').mockImplementation(async () => {
      serverCard = cardWith([TRUCK_RATE]);
    });

    renderEditor();
    await screen.findAllByText(/Base .*30/);
    await confirmRemoval(EXPEDITE.name);

    await waitFor(() => expect(levelRow(EXPEDITE.name)).toBeNull());
    const live = new URLSearchParams(window.location.search);
    expect(live.get('sl')).toBeNull();
    expect(live.get('to')).toBeNull();
    expect(screen.getAllByText('Pick a service level first.').length).toBeGreaterThan(0);
  });

  it('tidies nothing when the removal fails, and shows why in its dialog', async () => {
    vi.spyOn(api, 'removeCardServiceLevel').mockRejectedValue(new Error('The server said no'));

    renderEditor();
    await screen.findAllByText(/Base .*30/);
    await confirmRemoval(EXPEDITE.name);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('alert').textContent).toContain('The server said no');
    expect(new URLSearchParams(window.location.search).get('sl')).toBe(EXPEDITE.id);
    expect(screen.queryByText('Removing…')).toBeNull();
    // Both levels are still on the card, each with its one price.
    expect(screen.getAllByText('1 zone priced')).toHaveLength(2);
  });
});
