/*
 * Rate cards shared by many customers: a card is created with just a title and
 * dates, customers are attached from the panel (never created there), a clash
 * with another active card is caught before the server is asked, and the
 * Generic card has no customer list and no Delete.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import type { RateCardDto } from '@/lib/api';

const listRateCards = vi.fn();
const listClients = vi.fn();
const listZoneLists = vi.fn();
const createRateCard = vi.fn();
const addRateCardClient = vi.fn();
const removeRateCardClient = vi.fn();
const deleteRateCard = vi.fn();
const updateRateCard = vi.fn();
const reference = vi.fn();

vi.mock('@/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...real,
    api: {
      listRateCards: (...a: unknown[]) => listRateCards(...a),
      listClients: (...a: unknown[]) => listClients(...a),
      listZoneLists: (...a: unknown[]) => listZoneLists(...a),
      createRateCard: (...a: unknown[]) => createRateCard(...a),
      addRateCardClient: (...a: unknown[]) => addRateCardClient(...a),
      removeRateCardClient: (...a: unknown[]) => removeRateCardClient(...a),
      deleteRateCard: (...a: unknown[]) => deleteRateCard(...a),
      updateRateCard: (...a: unknown[]) => updateRateCard(...a),
      reference: (...a: unknown[]) => reference(...a),
    },
  };
});

let role: 'admin' | 'operator' = 'admin';
vi.mock('@/state/AuthProvider', () => ({
  useAuth: () => ({
    user: { id: 'u1', email: 'someone@innovoxpress.com', name: 'Someone', role },
  }),
}));

import { RateCardsPage } from '../RateCardsPage';

const ACME = { id: 'c-1', name: 'Acme', code: 'ACM' };
const BOLT = { id: 'c-2', name: 'Bolt', code: 'BLT' };

function card(over: Partial<RateCardDto> & { id: string; name: string }): RateCardDto {
  return {
    memo: null,
    active: true,
    validFrom: '2026-01-01T00:00:00.000Z',
    validTo: '2026-12-31T00:00:00.000Z',
    levyPct: 0,
    rateCount: 0,
    clients: [],
    zoneList: null,
    isGeneric: false,
    revision: 1,
    ...over,
  } as unknown as RateCardDto;
}

/** What the server holds; the add/remove mocks change it so a refetch agrees. */
let store: RateCardDto[] = [];

function renderPage() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <MemoryRouter>
          <RateCardsPage />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

const pickerTrigger = () => screen.getByRole('button', { name: /^Customer:/ });
const listbox = () => screen.getByRole('listbox', { name: 'Customers' });

describe('RateCardsPage — customers on a rate card', () => {
  beforeEach(() => {
    role = 'admin';
    store = [];
    for (const m of [
      listRateCards,
      listClients,
      listZoneLists,
      createRateCard,
      addRateCardClient,
      removeRateCardClient,
      deleteRateCard,
      updateRateCard,
      reference,
    ]) {
      m.mockReset();
    }
    listRateCards.mockImplementation(async () => store);
    listClients.mockResolvedValue([ACME, BOLT]);
    listZoneLists.mockResolvedValue([{ id: 'zl-1', name: 'GTA zones' }]);
    reference.mockResolvedValue({ clients: [ACME, BOLT], drivers: [], serviceLevels: [] });
  });

  afterEach(() => cleanup());

  it('creates a card with just a title and dates, sending no customer or zone list', async () => {
    const created = card({ id: 'rc-new', name: 'Spring' });
    createRateCard.mockImplementation(async () => {
      store = [created];
      return created;
    });
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: 'New rate card' }));
    const create = await screen.findByRole('button', { name: 'Create' });
    expect((create as HTMLButtonElement).disabled).toBe(true);

    await user.type(screen.getByPlaceholderText('e.g. Apple Express'), 'Spring');
    expect((create as HTMLButtonElement).disabled).toBe(false);
    await user.click(create);

    await waitFor(() => expect(createRateCard).toHaveBeenCalledTimes(1));
    const payload = createRateCard.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.name).toBe('Spring');
    expect(payload.validFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(payload.validTo).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(payload).not.toHaveProperty('clientIds');
    expect(payload).not.toHaveProperty('clientId');
    expect(payload).not.toHaveProperty('zoneListId');
  });

  it('adds a customer from the picker, which offers no "+ New customer"', async () => {
    store = [card({ id: 'rc-1', name: 'Acme 2026', clients: [ACME] })];
    addRateCardClient.mockImplementation(async (cardId: string, clientId: string) => {
      const added = [ACME, BOLT].find((c) => c.id === clientId)!;
      store = store.map((c) => (c.id === cardId ? card({ ...c, clients: [...c.clients, added] }) : c));
      return store.find((c) => c.id === cardId);
    });
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Select Acme 2026' }));
    expect(screen.getByText('Customers assigned to rate card')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove Acme' })).toBeTruthy();

    await user.click(pickerTrigger());
    const bolt = await within(listbox()).findByRole('option', { name: /^Bolt/ });
    expect(within(listbox()).queryByRole('option', { name: '+ New customer' })).toBeNull();
    await user.click(bolt);

    await waitFor(() => expect(addRateCardClient).toHaveBeenCalledWith('rc-1', 'c-2'));
    expect(await screen.findByRole('button', { name: 'Remove Bolt' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('warns inline and does not call the API when the customer has an overlapping active card', async () => {
    store = [
      card({
        id: 'rc-1',
        name: 'Bolt 2027',
        validFrom: '2026-06-01T00:00:00.000Z',
        validTo: '2027-05-31T00:00:00.000Z',
      }),
      card({ id: 'rc-2', name: 'Bolt 2026', clients: [BOLT] }),
    ];
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Select Bolt 2027' }));
    await user.click(pickerTrigger());
    await user.click(await within(listbox()).findByRole('option', { name: /^Bolt/ }));

    expect(
      await screen.findByText(
        'Bolt already has an active rate card for these dates: Bolt 2026 (2026-01-01 – 2026-12-31).',
      ),
    ).toBeTruthy();
    expect(addRateCardClient).not.toHaveBeenCalled();
  });

  it('lets a customer be added to an inactive draft card despite an overlapping active card', async () => {
    // The server checks overlap only when the target card is active, so a draft can be prepared.
    store = [
      card({ id: 'rc-1', name: 'Bolt 2026 v2', active: false }),
      card({ id: 'rc-2', name: 'Bolt 2026', clients: [BOLT] }),
    ];
    addRateCardClient.mockImplementation(async (cardId: string, clientId: string) => {
      const added = [ACME, BOLT].find((c) => c.id === clientId)!;
      store = store.map((c) => (c.id === cardId ? card({ ...c, clients: [...c.clients, added] }) : c));
      return store.find((c) => c.id === cardId);
    });
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Select Bolt 2026 v2' }));
    await user.click(pickerTrigger());
    await user.click(await within(listbox()).findByRole('option', { name: /^Bolt/ }));

    await waitFor(() => expect(addRateCardClient).toHaveBeenCalledWith('rc-1', 'c-2'));
    expect(screen.queryByText(/already has an active rate card/)).toBeNull();
  });

  it("shows the server's refusal inline when an add is rejected", async () => {
    store = [card({ id: 'rc-1', name: 'Acme 2026' })];
    addRateCardClient.mockRejectedValue(new Error('Acme already has an active rate card for these dates.'));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Select Acme 2026' }));
    await user.click(pickerTrigger());
    await user.click(await within(listbox()).findByRole('option', { name: /^Acme/ }));

    await waitFor(() => expect(addRateCardClient).toHaveBeenCalledWith('rc-1', 'c-1'));
    expect(
      (await screen.findByText('Acme already has an active rate card for these dates.')).getAttribute('role'),
    ).toBe('alert');
  });

  it('removes a customer with its ✖ button', async () => {
    store = [card({ id: 'rc-1', name: 'Acme 2026', clients: [ACME, BOLT] })];
    removeRateCardClient.mockImplementation(async (cardId: string, clientId: string) => {
      store = store.map((c) =>
        c.id === cardId ? card({ ...c, clients: c.clients.filter((x) => x.id !== clientId) }) : c,
      );
      return store.find((c) => c.id === cardId);
    });
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Select Acme 2026' }));
    await user.click(screen.getByRole('button', { name: 'Remove Bolt' }));

    await waitFor(() => expect(removeRateCardClient).toHaveBeenCalledWith('rc-1', 'c-2'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove Bolt' })).toBeNull());
    expect(screen.getByRole('button', { name: 'Remove Acme' })).toBeTruthy();
  });

  it('lists customers in the grid and marks the Generic card', async () => {
    store = [
      card({ id: 'rc-g', name: 'Generic', isGeneric: true }),
      card({ id: 'rc-1', name: 'Shared 2026', clients: [ACME, BOLT] }),
      card({ id: 'rc-2', name: 'Empty 2026' }),
    ];
    renderPage();

    expect(await screen.findByText('All customers without a matching card')).toBeTruthy();
    expect(screen.getByText('Acme, Bolt')).toBeTruthy();
    expect(screen.getByText('—')).toBeTruthy();
  });

  it('gives the Generic card no customer list and no Delete', async () => {
    store = [
      card({ id: 'rc-g', name: 'Generic', isGeneric: true }),
      card({ id: 'rc-1', name: 'Acme 2026', clients: [ACME] }),
    ];
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Select Generic' }));
    expect(screen.getByText('Applies to every customer without a matching rate card.')).toBeTruthy();
    expect(screen.queryByText('Customers assigned to rate card')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Customer:/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    // Deactivating is still how it is retired.
    expect(screen.getByText('Enable rate')).toBeTruthy();

    // An ordinary card keeps its Delete.
    await user.click(screen.getByRole('button', { name: 'Select Acme 2026' }));
    expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy();
  });

  it('shows an operator the customers without the add and remove controls', async () => {
    role = 'operator';
    store = [card({ id: 'rc-1', name: 'Acme 2026', clients: [ACME] })];
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Select Acme 2026' }));
    expect(screen.getByText('Customers assigned to rate card')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove Acme' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Customer:/ })).toBeNull();
  });
});
