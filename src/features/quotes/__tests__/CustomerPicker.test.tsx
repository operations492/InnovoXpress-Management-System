import { useState } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientSearchDto } from '@/lib/api';

const searchClients = vi.fn();
const quickCreateClient = vi.fn();
const reference = vi.fn();
vi.mock('@/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...real,
    api: {
      ...real.api,
      searchClients: (...args: unknown[]) => searchClients(...args),
      quickCreateClient: (...args: unknown[]) => quickCreateClient(...args),
      reference: (...args: unknown[]) => reference(...args),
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

/** Active customers as /api/reference lists them — deliberately not alphabetical. */
const REFERENCE_CLIENTS = [
  { id: 'c-tcs', name: 'TCS', code: 'TCS', address: null },
  { id: 'c-apx', name: 'Apple Express', code: 'APX', address: null },
  { id: 'c-daraz', name: 'Daraz', code: 'DRZ', address: null },
];

interface HarnessProps {
  onPicked: (c: PickedCustomer) => void;
  initial?: PickedCustomer | null;
  invalid?: boolean;
  disabled?: boolean;
}

function Harness({ onPicked, initial = null, invalid, disabled }: HarnessProps) {
  const [value, setValue] = useState<PickedCustomer | null>(initial);
  return (
    <CustomerPicker
      value={value}
      invalid={invalid}
      disabled={disabled}
      onChange={(c) => {
        setValue(c);
        onPicked(c);
      }}
    />
  );
}

function renderPicker(onPicked: (c: PickedCustomer) => void = () => {}, extra: Omit<HarnessProps, 'onPicked'> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <Harness onPicked={onPicked} {...extra} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('CustomerPicker', () => {
  beforeEach(() => {
    searchClients.mockReset();
    quickCreateClient.mockReset();
    reference.mockReset();
    reference.mockResolvedValue({ clients: REFERENCE_CLIENTS, drivers: [], serviceLevels: [] });
  });

  it('offers no Walk-in: with nothing typed it lists the active customers alphabetically', async () => {
    const onPicked = vi.fn();
    const user = userEvent.setup();
    renderPicker(onPicked);

    expect(await screen.findByText('Apple Express')).toBeTruthy();
    expect(screen.getByText('Type to search')).toBeTruthy();
    expect(screen.queryByText(/walk-in/i)).toBeNull();
    const rows = within(screen.getByRole('group', { name: 'Customers' }))
      .getAllByRole('button')
      .map((b) => b.textContent);
    expect(rows).toEqual(['Apple ExpressAPX', 'DarazDRZ', 'TCSTCS']);
    // The server is not searched for an empty box.
    expect(searchClients).not.toHaveBeenCalled();

    await user.click(screen.getByText('Daraz'));
    expect(onPicked).toHaveBeenCalledWith({ id: 'c-daraz', name: 'Daraz', code: 'DRZ', phone: null });
    expect(screen.getByTestId('picked-customer').textContent).toBe('Daraz (DRZ)');
  });

  it('caps the first list at 50 customers', async () => {
    reference.mockResolvedValue({
      clients: Array.from({ length: 60 }, (_, i) => ({
        id: `c${i}`,
        name: `Customer ${String(i).padStart(2, '0')}`,
        code: `C${i}`,
        address: null,
      })),
      drivers: [],
      serviceLevels: [],
    });
    renderPicker();
    expect(await screen.findByText('Customer 00')).toBeTruthy();
    expect(screen.getByText('Customer 49')).toBeTruthy();
    expect(screen.queryByText('Customer 50')).toBeNull();
  });

  it('searches the server from two characters and badges a phone match', async () => {
    searchClients.mockResolvedValue([DARAZ]);
    const user = userEvent.setup();
    renderPicker();

    await user.type(screen.getByPlaceholderText('Search by phone, name or code'), '4165550140');

    expect(await screen.findByText('phone match')).toBeTruthy();
    expect(screen.getByText('Daraz')).toBeTruthy();
    expect(screen.getByText('DRZ')).toBeTruthy();
    expect(searchClients).toHaveBeenLastCalledWith('4165550140');
  });

  it('says so when nothing matches, offering + New customer and nothing else', async () => {
    searchClients.mockResolvedValue([]);
    const user = userEvent.setup();
    renderPicker();

    await user.type(screen.getByPlaceholderText('Search by phone, name or code'), 'Nobody');
    expect(await screen.findByText('No customer found.')).toBeTruthy();
    expect(within(screen.getByRole('group', { name: 'Customers' })).queryAllByRole('button')).toEqual([]);
    expect(screen.getByRole('button', { name: '+ New customer' })).toBeTruthy();
  });

  it('shows a preselected customer that has no phone, and can change it', async () => {
    const user = userEvent.setup();
    renderPicker(() => {}, { initial: { id: 'c-apx', name: 'Apple Express', code: 'APX' } });

    expect(screen.getByTestId('picked-customer').textContent).toBe('Apple Express (APX)');
    await user.click(screen.getByRole('button', { name: 'Change' }));
    expect(screen.getByPlaceholderText('Search by phone, name or code')).toBeTruthy();
  });

  it('is read-only when disabled', () => {
    renderPicker(() => {}, { initial: { id: 'c-apx', name: 'Apple Express', code: 'APX' }, disabled: true });
    expect(screen.getByTestId('picked-customer').textContent).toBe('Apple Express (APX)');
    expect(screen.queryByRole('button', { name: 'Change' })).toBeNull();
    expect(screen.queryByPlaceholderText('Search by phone, name or code')).toBeNull();
  });

  it('marks the search invalid when asked', () => {
    renderPicker(() => {}, { invalid: true });
    expect(screen.getByPlaceholderText('Search by phone, name or code').getAttribute('aria-invalid')).toBe('true');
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
