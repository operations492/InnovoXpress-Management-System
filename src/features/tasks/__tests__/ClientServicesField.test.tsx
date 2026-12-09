import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { api, type AdditionalServiceDto, type ClientServicesDto } from '@/lib/api';
import { ClientServicesField } from '../components/ClientServicesField';

/**
 * The chips under the services dropdown show each charge's price beside its
 * name, read from the same rows the dropdown lists: the customer's own price
 * where their card has one, else the standard price — and no price at all
 * while the lists load or for a charge no longer offered.
 */

const svc = (id: string, name: string, defaultRate: number | null): AdditionalServiceDto => ({
  id,
  name,
  defaultRate,
  active: true,
  sortOrder: 0,
  trigger: 'MANUAL',
  hours: {} as AdditionalServiceDto['hours'],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

const CATALOGUE = [
  svc('s-test', 'test', 20),
  svc('s-tail', 'Tailgate', 50),
  // No standard price and not on the customer's card: never offered.
  svc('s-old', 'Old charge', null),
];

const THEIRS: ClientServicesDto = {
  rateCard: { id: 'rc1', name: 'Daraz 2026' },
  problem: null,
  services: [{ id: 's-tail', name: 'Tailgate', rate: 35, override: true }],
  serviceLevels: [],
};

const spies: Array<{ mockRestore: () => void }> = [];

function renderField(value: string[], clientId: string | null) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ClientServicesField clientId={clientId} value={value} onChange={() => {}} />
    </QueryClientProvider>,
  );
}

/** A chip's whole text, found by its remove button. */
const chipText = (name: string) =>
  (screen.getByRole('button', { name: `Remove ${name}` }).parentElement?.textContent ?? '')
    .replace(/\s+/g, ' ')
    .trim();

afterEach(() => {
  cleanup();
  spies.splice(0).forEach((s) => s.mockRestore());
});

describe('ClientServicesField chips', () => {
  it("shows each chip's price: the customer's own where they have one, else the standard", async () => {
    spies.push(vi.spyOn(api, 'listAdditionalServices').mockResolvedValue(CATALOGUE));
    spies.push(vi.spyOn(api, 'listClientServices').mockResolvedValue(THEIRS));

    renderField(['s-test', 's-tail'], 'c1');

    // Not on their card: the standard price.
    await waitFor(() => expect(chipText('test')).toBe('test · $20.00'));
    // On their card: their $35, not the standard $50.
    expect(chipText('Tailgate')).toBe('Tailgate · $35.00');
    // The name is still its own element.
    expect(screen.getByText('test')).toBeTruthy();
  });

  it('shows the name only while the lists load and for a charge with no price', async () => {
    let resolveTheirs!: (v: ClientServicesDto) => void;
    spies.push(vi.spyOn(api, 'listAdditionalServices').mockResolvedValue(CATALOGUE));
    spies.push(
      vi.spyOn(api, 'listClientServices').mockReturnValue(
        new Promise<ClientServicesDto>((r) => {
          resolveTheirs = r;
        }),
      ),
    );

    renderField(['s-test', 's-old'], 'c1');

    // The catalogue is in (the chip is named), but their list is not: no
    // price yet, rather than the standard one flashing up first.
    await screen.findByText('test');
    expect(chipText('test')).toBe('test');
    expect(chipText('Old charge')).not.toContain('$');

    await act(async () => resolveTheirs(THEIRS));

    await waitFor(() => expect(chipText('test')).toBe('test · $20.00'));
    // Priced nowhere: name only — never $0.00 or NaN.
    expect(chipText('Old charge')).toBe('Old charge · no longer offered');
  });

  it("follows the order's service level, with no stale price from the last level", async () => {
    let resolveL2!: (v: ClientServicesDto) => void;
    const atRate = (rate: number): ClientServicesDto => ({
      ...THEIRS,
      services: [{ id: 's-tail', name: 'Tailgate', rate, override: true }],
    });
    spies.push(vi.spyOn(api, 'listAdditionalServices').mockResolvedValue(CATALOGUE));
    const theirsSpy = vi
      .spyOn(api, 'listClientServices')
      .mockImplementation((_clientId, level) =>
        level === 'L2'
          ? new Promise<ClientServicesDto>((r) => {
              resolveL2 = r;
            })
          : Promise.resolve(atRate(35)),
      );
    spies.push(theirsSpy);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const field = (level: string) => (
      <QueryClientProvider client={qc}>
        <ClientServicesField clientId="c1" serviceLevelId={level} value={['s-tail']} onChange={() => {}} />
      </QueryClientProvider>
    );
    const { rerender } = render(field('L1'));

    await waitFor(() => expect(chipText('Tailgate')).toBe('Tailgate · $35.00'));
    expect(theirsSpy).toHaveBeenCalledWith('c1', 'L1');

    rerender(field('L2'));
    await waitFor(() => expect(theirsSpy).toHaveBeenCalledWith('c1', 'L2'));
    // L1's price must not linger while L2's loads.
    expect(chipText('Tailgate')).toBe('Tailgate');

    await act(async () => resolveL2(atRate(40)));
    await waitFor(() => expect(chipText('Tailgate')).toBe('Tailgate · $40.00'));
  });

  it('asks for a service level, rather than calling the card empty, until one is picked', async () => {
    spies.push(vi.spyOn(api, 'listAdditionalServices').mockResolvedValue(CATALOGUE));
    // With no level the server prices nothing from the card.
    spies.push(vi.spyOn(api, 'listClientServices').mockResolvedValue({ ...THEIRS, services: [] }));

    renderField([], 'c1');
    fireEvent.click(screen.getByRole('button', { name: /select services/i }));

    expect(await screen.findByText('Pick a service level to see their prices.')).toBeTruthy();
    expect(screen.queryByText('No charges are priced on their card.')).toBeNull();
  });
});
