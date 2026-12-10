/**
 * The rate card editor outside its page: embedded in RateCardDialog (local
 * selection, no router, guarded close) and a card with no zone list yet.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ReactNode } from 'react';
import { ToastProvider } from '@/components/Toast';
import { api, type RateCardDetailDto } from '@/lib/api';
import { RateCardDialog } from '../components/rateCard/RateCardDialog';
import { RateCardEditorPage } from '../RateCardEditorPage';
import { RateCardTestPage } from '../RateCardTestPage';

const LEVEL = { id: 'sl-1', name: 'Expedite', active: true };
const ZONE = { id: 'z-1', name: 'Downtown', active: true };

function makeCard(over: Partial<Record<string, unknown>> = {}): RateCardDetailDto {
  return {
    id: 'card-1',
    name: 'Acme 2026',
    clients: [
      { id: 'c1', name: 'Acme', code: 'ACM' },
      { id: 'c2', name: 'Beta', code: 'BET' },
    ],
    isGeneric: false,
    revision: 1,
    zoneList: { id: 'zl-1', name: 'GTA' },
    validFrom: '2026-01-01T00:00:00.000Z',
    validTo: '2026-12-31T00:00:00.000Z',
    active: true,
    rates: [
      {
        id: 'r-1',
        serviceLevel: { id: LEVEL.id, name: LEVEL.name },
        toZone: { id: ZONE.id, name: ZONE.name },
        baseRate: 450,
        freeKm: 50,
        ratePerKm: 1.85,
        freeWaitMinutes: 15,
        waitRatePerMinute: 0.5,
      },
    ],
    services: [],
    ...over,
  } as unknown as RateCardDetailDto;
}

let card: RateCardDetailDto;

beforeEach(() => {
  card = makeCard();
  vi.spyOn(api, 'getRateCard').mockImplementation(async () => structuredClone(card));
  vi.spyOn(api, 'getZoneList').mockResolvedValue({ id: 'zl-1', name: 'GTA', zones: [ZONE] } as never);
  vi.spyOn(api, 'listServiceLevels').mockResolvedValue([LEVEL] as never);
  vi.spyOn(api, 'listFreightItems').mockResolvedValue([] as never);
  vi.spyOn(api, 'listAdditionalServices').mockResolvedValue([] as never);
  vi.spyOn(api, 'listCardServices').mockResolvedValue([] as never);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function wrap(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>,
  );
}

describe('RateCardDialog — the editor embedded', () => {
  it('opens on the first price with local selection, no router and no links out', async () => {
    const before = window.location.search;
    // No Router above it on purpose: embedded mode must never need one.
    wrap(<RateCardDialog cardId="card-1" open onClose={() => {}} />);

    expect(await screen.findByRole('heading', { name: 'Acme 2026' })).toBeInTheDocument();
    expect(await screen.findByText(/Acme, Beta · GTA · 2026-01-01 → 2026-12-31/)).toBeInTheDocument();
    // The first saved price is selected, in local state: its zone is listed in Step 3.
    expect(await screen.findByText('Downtown')).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByRole('spinbutton').length).toBeGreaterThan(0));
    expect(window.location.search).toBe(before);

    expect(screen.queryByRole('button', { name: 'Test price' })).toBeNull();
    expect(screen.queryByText('← Rate cards')).toBeNull();
    expect(screen.queryByText(/Manage service levels/)).toBeNull();
    expect(screen.queryByText(/Edit or add freight items/)).toBeNull();
    expect(screen.queryByText(/Edit zones in/)).toBeNull();
  });

  it('asks before Esc throws away an unsaved price, and closes once discarded', async () => {
    const onClose = vi.fn();
    wrap(<RateCardDialog cardId="card-1" open onClose={onClose} />);

    await waitFor(() => expect(screen.getAllByRole('spinbutton').length).toBeGreaterThan(0));
    fireEvent.change(screen.getAllByRole('spinbutton')[0], { target: { value: '999' } });

    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(await screen.findByText('Discard unsaved changes?')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('closes straight away when nothing is unsaved', async () => {
    const onClose = vi.fn();
    wrap(<RateCardDialog cardId="card-1" open onClose={onClose} />);

    await screen.findByText('Downtown');
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Discard unsaved changes?')).toBeNull();
  });

  it('labels the Generic card by its reach rather than a customer', async () => {
    card = makeCard({ name: 'Generic', isGeneric: true, clients: [] });
    wrap(<RateCardDialog cardId="card-1" open onClose={() => {}} />);

    expect(
      await screen.findByText(/Generic — applies to every customer without a matching card · GTA/),
    ).toBeInTheDocument();
  });
});

describe('a card with no zone list', () => {
  beforeEach(() => {
    card = makeCard({ zoneList: null });
  });

  it('says to choose one first, skips the zone-list query, and links to Rate Cards when routed', async () => {
    wrap(
      <MemoryRouter initialEntries={['/finance/rate-cards/card-1']}>
        <Routes>
          <Route path="/finance/rate-cards/:cardId" element={<RateCardEditorPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Choose a zone list for this card first.')).toBeInTheDocument();
    expect(screen.getByText(/Acme, Beta · No zone list ·/)).toBeInTheDocument();
    expect(screen.getByText('Open Rate Cards →')).toBeInTheDocument();
    expect(screen.getByText(/no zones to price/)).toBeInTheDocument();
    expect(screen.getByText(/nothing to price/)).toBeInTheDocument();
    expect(screen.queryAllByRole('spinbutton')).toHaveLength(0);
    expect(api.getZoneList).not.toHaveBeenCalled();
  });

  it('shows the same notice embedded, without a link out', async () => {
    wrap(<RateCardDialog cardId="card-1" open onClose={() => {}} />);

    expect(await screen.findByText('Choose a zone list for this card first.')).toBeInTheDocument();
    expect(screen.queryByText('Open Rate Cards →')).toBeNull();
    expect(api.getZoneList).not.toHaveBeenCalled();
  });

  it('keeps Test price from pricing against nothing', async () => {
    wrap(
      <MemoryRouter initialEntries={['/finance/rate-cards/card-1/test']}>
        <Routes>
          <Route path="/finance/rate-cards/:cardId/test" element={<RateCardTestPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Choose a zone list for this card first.')).toBeInTheDocument();
    expect(screen.getByText(/Acme 2026 · Acme, Beta · No zone list ·/)).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('V6B 1A1'), { target: { value: 'M5V 3L9' } });
    expect(screen.getByRole('button', { name: 'Price it' })).toBeDisabled();
  });
});
