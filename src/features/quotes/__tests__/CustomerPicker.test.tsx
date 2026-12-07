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

/** The closed, one-line field. Only queryable while the list is shut (the open list hides the rest). */
const trigger = () => screen.getByRole('button', { name: /^Customer:/ });
const searchBox = () => screen.getByRole('combobox', { name: 'Search customers' });
const listbox = () => screen.getByRole('listbox', { name: 'Customers' });
const optionTexts = () =>
  within(listbox())
    .getAllByRole('option')
    .map((o) => o.textContent);
const isOpen = () => screen.queryByRole('listbox', { name: 'Customers' }) !== null;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

type User = ReturnType<typeof userEvent.setup>;
async function openPicker(user: User) {
  await user.click(trigger());
  return searchBox();
}

describe('CustomerPicker', () => {
  beforeEach(() => {
    searchClients.mockReset();
    quickCreateClient.mockReset();
    reference.mockReset();
    reference.mockResolvedValue({ clients: REFERENCE_CLIENTS, drivers: [], serviceLevels: [] });
  });

  it('closed, it is one line: the picked customer by name, then the code and phone muted', () => {
    renderPicker(() => {}, { initial: { id: 'c-new', name: 'Jane Doe', code: 'JD', phone: '416 555 0199' } });

    expect(screen.getByTestId('picked-customer').textContent).toBe('Jane Doe (JD) · 416 555 0199');
    expect(screen.getByText('(JD) · 416 555 0199').className).toContain('text-muted-foreground');
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    // No list sitting open inside the form.
    expect(isOpen()).toBe(false);
    expect(screen.queryByPlaceholderText('Search by phone, name or code')).toBeNull();
  });

  it('shows the placeholder when nobody is picked', () => {
    renderPicker();
    expect(screen.getByTestId('picked-customer').textContent).toBe('Pick a customer…');
    expect(trigger()).toBeEnabled();
  });

  it('offers no Walk-in: opened, with nothing typed it lists the active customers alphabetically', async () => {
    const onPicked = vi.fn();
    const user = userEvent.setup();
    renderPicker(onPicked);

    const box = await openPicker(user);
    expect(box).toHaveFocus();
    expect(await within(listbox()).findByText('Apple Express')).toBeTruthy();
    expect(screen.getByText('Type to search')).toBeTruthy();
    expect(screen.queryByText(/walk-in/i)).toBeNull();
    expect(optionTexts()).toEqual(['Apple ExpressAPX', 'DarazDRZ', 'TCSTCS', '+ New customer']);

    // One character narrows the reference list by name or code, and the server is not asked.
    await user.type(box, 't');
    await wait(300);
    expect(optionTexts()).toEqual(['TCSTCS', '+ New customer']);
    expect(searchClients).not.toHaveBeenCalled();
    await user.keyboard('{Backspace}');
    expect(optionTexts()).toEqual(['Apple ExpressAPX', 'DarazDRZ', 'TCSTCS', '+ New customer']);

    await user.click(within(listbox()).getByText('Daraz'));
    expect(onPicked).toHaveBeenCalledWith({ id: 'c-daraz', name: 'Daraz', code: 'DRZ', phone: null });
    // Picking closes the list.
    expect(isOpen()).toBe(false);
    expect(screen.getByTestId('picked-customer').textContent).toBe('Daraz (DRZ)');
  });

  it('caps the first list at 50 customers, with + New customer still last', async () => {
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
    const user = userEvent.setup();
    renderPicker();
    await openPicker(user);

    expect(await screen.findByText('Customer 00')).toBeTruthy();
    expect(screen.getByText('Customer 49')).toBeTruthy();
    expect(screen.queryByText('Customer 50')).toBeNull();
    const texts = optionTexts();
    expect(texts).toHaveLength(51);
    expect(texts.at(-1)).toBe('+ New customer');
  });

  it('searches the server from two characters and badges a phone match', async () => {
    searchClients.mockResolvedValue([DARAZ]);
    const user = userEvent.setup();
    renderPicker();

    await user.type(await openPicker(user), '4165550140');

    expect(await screen.findByText('phone match')).toBeTruthy();
    expect(within(listbox()).getByText('Daraz')).toBeTruthy();
    expect(screen.getByText('DRZ')).toBeTruthy();
    expect(screen.getByText('+1 416 555 0140')).toBeTruthy();
    expect(screen.queryByText('Type to search')).toBeNull();
    expect(searchClients).toHaveBeenLastCalledWith('4165550140');
    expect(optionTexts().at(-1)).toBe('+ New customer');
  });

  it('says it is searching while the server answers, and shows a failed search', async () => {
    let fail: (e: unknown) => void = () => {};
    searchClients.mockImplementation(() => new Promise((_, reject) => (fail = reject)));
    const user = userEvent.setup();
    renderPicker();

    await user.type(await openPicker(user), 'Acme');
    expect(await screen.findByText('Searching…')).toBeTruthy();
    // Only the way to add someone while nothing has come back.
    expect(optionTexts()).toEqual(['+ New customer']);

    await waitFor(() => expect(searchClients).toHaveBeenLastCalledWith('Acme'));
    fail(new ApiError(500, 'INTERNAL', 'Search is unavailable'));
    expect(await screen.findByText('Search is unavailable')).toBeTruthy();
    expect(screen.queryByText('Searching…')).toBeNull();
  });

  it('says so when nothing matches, offering + New customer and nothing else', async () => {
    searchClients.mockResolvedValue([]);
    const user = userEvent.setup();
    renderPicker();

    await user.type(await openPicker(user), 'Nobody');
    expect(await screen.findByText('No customer found.')).toBeTruthy();
    expect(optionTexts()).toEqual(['+ New customer']);
  });

  it('works from the keyboard: arrows move, Enter picks, Escape closes', async () => {
    const onPicked = vi.fn();
    const user = userEvent.setup();
    renderPicker(onPicked);

    const box = await openPicker(user);
    await within(listbox()).findByText('Apple Express');
    const option = (name: RegExp) => within(listbox()).getByRole('option', { name });

    expect(option(/^Apple Express/).getAttribute('aria-selected')).toBe('true');
    await user.keyboard('{ArrowDown}');
    expect(option(/^Daraz/).getAttribute('aria-selected')).toBe('true');
    expect(box.getAttribute('aria-activedescendant')).toBe(option(/^Daraz/).id);
    // Up from the top wraps round to the last entry.
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(option(/New customer/).getAttribute('aria-selected')).toBe('true');
    await user.keyboard('{ArrowDown}{ArrowDown}');
    await user.keyboard('{Enter}');

    expect(onPicked).toHaveBeenCalledWith({ id: 'c-daraz', name: 'Daraz', code: 'DRZ', phone: null });
    expect(isOpen()).toBe(false);

    await openPicker(user);
    await user.keyboard('{Escape}');
    expect(isOpen()).toBe(false);
    expect(onPicked).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('picked-customer').textContent).toBe('Daraz (DRZ)');
  });

  it('with one character typed, Enter picks a customer that matches it, not the first alphabetically', async () => {
    const onPicked = vi.fn();
    const user = userEvent.setup();
    renderPicker(onPicked);

    const box = await openPicker(user);
    await within(listbox()).findByText('Apple Express');
    await user.type(box, 'T{Enter}');

    expect(onPicked).toHaveBeenCalledTimes(1);
    expect(onPicked).toHaveBeenCalledWith({ id: 'c-tcs', name: 'TCS', code: 'TCS', phone: null });

    // A letter nobody's name or code starts with leaves only + New customer, so Enter cannot mis-pick.
    await user.type(await openPicker(user), 'X');
    expect(optionTexts()).toEqual(['+ New customer']);
    expect(screen.getByText('No customer found.')).toBeTruthy();
    await user.keyboard('{Enter}');
    expect(onPicked).toHaveBeenCalledTimes(1);
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('X');
  });

  it('keeps the focus in the search box when the mouse presses inside the list', async () => {
    const user = userEvent.setup();
    renderPicker();

    const box = await openPicker(user);
    await within(listbox()).findByText('Apple Express');

    // A press on a note, or on a row the operator then drags off, must not take the focus.
    await user.click(screen.getByText('Type to search'));
    expect(box).toHaveFocus();
    await user.pointer({ keys: '[MouseLeft>]', target: within(listbox()).getByRole('option', { name: /^Daraz/ }) });
    expect(box).toHaveFocus();
    await user.pointer({ keys: '[/MouseLeft]', target: screen.getByText('Type to search') });
    expect(isOpen()).toBe(true);
    expect(box).toHaveFocus();

    // So typing still reaches the search.
    await user.keyboard('t');
    expect((box as HTMLInputElement).value).toBe('t');
    expect(optionTexts()).toEqual(['TCSTCS', '+ New customer']);
  });

  it('shows a preselected customer that has no phone, and can change it', async () => {
    const onPicked = vi.fn();
    const user = userEvent.setup();
    renderPicker(onPicked, { initial: { id: 'c-apx', name: 'Apple Express', code: 'APX' } });

    expect(screen.getByTestId('picked-customer').textContent).toBe('Apple Express (APX)');
    await openPicker(user);
    await user.click(await within(listbox()).findByRole('option', { name: /^TCS/ }));
    expect(onPicked).toHaveBeenCalledWith({ id: 'c-tcs', name: 'TCS', code: 'TCS', phone: null });
    expect(screen.getByTestId('picked-customer').textContent).toBe('TCS (TCS)');
  });

  it('is read-only when disabled: it never opens', async () => {
    const user = userEvent.setup();
    renderPicker(() => {}, { initial: { id: 'c-apx', name: 'Apple Express', code: 'APX' }, disabled: true });

    expect(screen.getByTestId('picked-customer').textContent).toBe('Apple Express (APX)');
    expect(trigger()).toBeDisabled();
    await user.click(trigger());
    expect(isOpen()).toBe(false);
    expect(screen.queryByPlaceholderText('Search by phone, name or code')).toBeNull();
  });

  it('marks the field invalid when asked', () => {
    renderPicker(() => {}, { invalid: true });
    expect(trigger().getAttribute('aria-invalid')).toBe('true');
    expect(trigger().className).toContain('border-destructive');
  });

  it('+ New customer closes the list, prefills the searched phone, posts and selects the new customer', async () => {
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

    await user.type(await openPicker(user), '416 555 0199');
    await screen.findByText('No customer found.');
    await user.click(screen.getByRole('option', { name: '+ New customer' }));

    expect(isOpen()).toBe(false);
    expect(screen.getByRole('form', { name: 'New customer' })).toBeTruthy();
    expect((screen.getByLabelText('Phone') as HTMLInputElement).value).toBe('416 555 0199');
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('');
    // Straight to the box still to fill.
    await waitFor(() => expect(screen.getByLabelText('Name')).toHaveFocus());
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
    // The form collapses once the customer is picked.
    expect(screen.queryByRole('form', { name: 'New customer' })).toBeNull();
    expect(await screen.findByText('Customer "Jane Doe" added (JD).')).toBeTruthy();
  });

  it('prefills the name when the search is not a phone number', async () => {
    searchClients.mockResolvedValue([]);
    const user = userEvent.setup();
    renderPicker();

    await user.type(await openPicker(user), 'Acme');
    await user.click(screen.getByRole('option', { name: '+ New customer' }));

    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Acme');
    expect((screen.getByLabelText('Phone') as HTMLInputElement).value).toBe('');
    await waitFor(() => expect(screen.getByLabelText('Phone')).toHaveFocus());
  });

  it('Cancel folds the new-customer form away without picking anyone', async () => {
    const onPicked = vi.fn();
    const user = userEvent.setup();
    renderPicker(onPicked);

    await openPicker(user);
    await user.click(screen.getByRole('option', { name: '+ New customer' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('form', { name: 'New customer' })).toBeNull();
    expect(onPicked).not.toHaveBeenCalled();
    expect(screen.getByTestId('picked-customer').textContent).toBe('Pick a customer…');
  });

  it('choosing + New customer again while the form is open keeps what was typed in it', async () => {
    const user = userEvent.setup();
    renderPicker();

    await openPicker(user);
    await user.click(screen.getByRole('option', { name: '+ New customer' }));
    await user.type(screen.getByLabelText('Name'), 'Ali Khan');
    await user.type(screen.getByLabelText('Email'), 'ali@example.com');
    await user.type(screen.getByLabelText('Company'), 'Khan Imports');

    await openPicker(user);
    await user.click(screen.getByRole('option', { name: '+ New customer' }));

    expect(isOpen()).toBe(false);
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Ali Khan');
    expect((screen.getByLabelText('Email') as HTMLInputElement).value).toBe('ali@example.com');
    expect((screen.getByLabelText('Company') as HTMLInputElement).value).toBe('Khan Imports');
    // Back to the box still to fill.
    await waitFor(() => expect(screen.getByLabelText('Phone')).toHaveFocus());
  });

  it('a customer picked while a new one is still being added stays picked', async () => {
    let finish: (c: unknown) => void = () => {};
    quickCreateClient.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    const onPicked = vi.fn();
    const user = userEvent.setup();
    renderPicker(onPicked);

    await openPicker(user);
    await user.click(screen.getByRole('option', { name: '+ New customer' }));
    await user.type(screen.getByLabelText('Name'), 'Jane Doe');
    await user.type(screen.getByLabelText('Phone'), '416 555 0199');
    await user.click(screen.getByRole('button', { name: 'Add customer' }));
    expect(screen.getByRole('button', { name: 'Adding…' })).toBeTruthy();

    // The operator changes their mind before the server answers.
    await openPicker(user);
    await user.click(await within(listbox()).findByRole('option', { name: /^Daraz/ }));
    expect(onPicked).toHaveBeenLastCalledWith({ id: 'c-daraz', name: 'Daraz', code: 'DRZ', phone: null });

    finish({ id: 'c-new', name: 'Jane Doe', code: 'JD', contactName: 'Jane Doe', phone: '416 555 0199', email: null });
    // The customer was created on the server, so the toast still says so…
    expect(await screen.findByText('Customer "Jane Doe" added (JD).')).toBeTruthy();
    // …but the field keeps the customer the operator picked.
    expect(onPicked).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('picked-customer').textContent).toBe('Daraz (DRZ)');
    expect(screen.queryByRole('form', { name: 'New customer' })).toBeNull();
  });

  it('shows the server 409 message under the form and keeps it filled', async () => {
    searchClients.mockResolvedValue([]);
    const message =
      'This phone number already belongs to "Daraz". Pick them from the search instead.';
    quickCreateClient.mockRejectedValue(new ApiError(409, 'CONFLICT', message));
    const onPicked = vi.fn();
    const user = userEvent.setup();
    renderPicker(onPicked);

    await openPicker(user);
    await user.click(screen.getByRole('option', { name: '+ New customer' }));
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
