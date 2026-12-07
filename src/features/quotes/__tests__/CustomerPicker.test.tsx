import { useState } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientSearchDto } from '@/lib/api';

const searchClients = vi.fn();
const quickCreateClient = vi.fn();
vi.mock('@/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...real,
    api: {
      ...real.api,
      searchClients: (...args: unknown[]) => searchClients(...args),
      quickCreateClient: (...args: unknown[]) => quickCreateClient(...args),
    },
  };
});

import { ApiError } from '@/lib/api';
import { ToastProvider } from '@/components/Toast';
import { CustomerPicker, type PickedCustomer } from '../components/CustomerPicker';

const DARAZ: ClientSearchDto = {
  id: 'c-daraz',
  name: 'Daraz',
  code: 'DRZ',
  contactName: 'Ali',
  phone: '+1 416 555 0140',
  email: null,
  matchedBy: 'PHONE',
};

function Harness({ onPicked }: { onPicked: (c: PickedCustomer) => void }) {
  const [value, setValue] = useState<PickedCustomer | null>(null);
  return (
    <CustomerPicker
      value={value}
      onChange={(c) => {
        setValue(c);
        onPicked(c);
      }}
    />
  );
}

function renderPicker(onPicked: (c: PickedCustomer) => void = () => {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <Harness onPicked={onPicked} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('CustomerPicker', () => {
  beforeEach(() => {
    searchClients.mockReset();
    quickCreateClient.mockReset();
  });

  it('lists Walk-in first and badges a phone match', async () => {
    searchClients.mockResolvedValue([DARAZ]);
    const user = userEvent.setup();
    renderPicker();

    expect(screen.getByText('Walk-in (no details)')).toBeTruthy();
    await user.type(screen.getByPlaceholderText('Search by phone, name or code'), '4165550140');

    expect(await screen.findByText('phone match')).toBeTruthy();
    expect(screen.getByText('Daraz')).toBeTruthy();
    expect(screen.getByText('DRZ')).toBeTruthy();
    expect(searchClients).toHaveBeenLastCalledWith('4165550140');
  });

  it('says so when nothing matches, and picking Walk-in selects it', async () => {
    searchClients.mockResolvedValue([]);
    const onPicked = vi.fn();
    const user = userEvent.setup();
    renderPicker(onPicked);

    await user.type(screen.getByPlaceholderText('Search by phone, name or code'), 'Nobody');
    expect(await screen.findByText('No customer found.')).toBeTruthy();

    await user.click(screen.getByText('Walk-in (no details)'));
    expect(onPicked).toHaveBeenCalledWith({ kind: 'WALK_IN' });
    expect(screen.getByTestId('picked-customer').textContent).toBe('Walk-in');
    expect(screen.getByRole('button', { name: 'Change' })).toBeTruthy();
  });

  it('+ New customer prefills the searched phone, posts and selects the new customer', async () => {
    searchClients.mockResolvedValue([]);
    quickCreateClient.mockResolvedValue({
      id: 'c-new',
      name: 'Jane Doe',
      code: 'JD',
      contactName: 'Jane Doe',
      phone: '416 555 0199',
      email: null,
    });
    const onPicked = vi.fn();
    const user = userEvent.setup();
    renderPicker(onPicked);

    await user.type(screen.getByPlaceholderText('Search by phone, name or code'), '416 555 0199');
    await screen.findByText('No customer found.');
    await user.click(screen.getByRole('button', { name: '+ New customer' }));

    expect((screen.getByLabelText('Phone') as HTMLInputElement).value).toBe('416 555 0199');
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('');
    await user.type(screen.getByLabelText('Name'), 'Jane Doe');
    await user.click(screen.getByRole('button', { name: 'Add customer' }));

    await waitFor(() =>
      expect(onPicked).toHaveBeenCalledWith({
        kind: 'CLIENT',
        id: 'c-new',
        name: 'Jane Doe',
        code: 'JD',
        phone: '416 555 0199',
      }),
    );
    expect(quickCreateClient).toHaveBeenCalledWith({
      name: 'Jane Doe',
      phone: '416 555 0199',
      email: null,
      company: null,
    });
    expect(screen.getByTestId('picked-customer').textContent).toBe('Jane Doe (JD) · 416 555 0199');
    expect(await screen.findByText('Customer "Jane Doe" added (JD).')).toBeTruthy();
  });

  it('prefills the name when the search is not a phone number', async () => {
    searchClients.mockResolvedValue([]);
    const user = userEvent.setup();
    renderPicker();

    await user.type(screen.getByPlaceholderText('Search by phone, name or code'), 'Acme');
    await user.click(screen.getByRole('button', { name: '+ New customer' }));

    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Acme');
    expect((screen.getByLabelText('Phone') as HTMLInputElement).value).toBe('');
  });

  it('shows the server 409 message under the form and keeps it filled', async () => {
    searchClients.mockResolvedValue([]);
    const message =
      'This phone number already belongs to "Daraz". Pick them from the search instead.';
    quickCreateClient.mockRejectedValue(new ApiError(409, 'CONFLICT', message));
    const onPicked = vi.fn();
    const user = userEvent.setup();
    renderPicker(onPicked);

    await user.click(screen.getByRole('button', { name: '+ New customer' }));
    await user.type(screen.getByLabelText('Name'), 'Ali Khan');
    await user.type(screen.getByLabelText('Phone'), '+1 416 555 0140');
    await user.type(screen.getByLabelText('Company'), 'Khan Imports');
    await user.click(screen.getByRole('button', { name: 'Add customer' }));

    expect((await screen.findByRole('alert')).textContent).toBe(message);
    expect(onPicked).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Ali Khan');
    expect((screen.getByLabelText('Phone') as HTMLInputElement).value).toBe('+1 416 555 0140');
    expect((screen.getByLabelText('Company') as HTMLInputElement).value).toBe('Khan Imports');
    expect(quickCreateClient).toHaveBeenCalledWith({
      name: 'Ali Khan',
      phone: '+1 416 555 0140',
      email: null,
      company: 'Khan Imports',
    });
  });
});
