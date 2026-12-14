import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AdminOnlyRoute } from '@/app/AdminOnlyRoute';

/**
 * Finance (Clients included) and Users sit behind this guard. It is not the
 * security — the server refuses a non-admin with a 403 — but it must keep a
 * non-admin off a page that cannot load, and let an admin straight through.
 */

let role: 'admin' | 'operator' | 'driver' = 'admin';

vi.mock('@/state/AuthProvider', () => ({
  useAuth: () => ({
    user: { id: 'u1', email: 'someone@innovoxpress.com', name: 'Someone', role },
  }),
}));

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<AdminOnlyRoute />}>
          <Route path="/finance/invoices" element={<div>Invoices page</div>} />
          <Route path="/finance/clients" element={<div>Clients page</div>} />
          <Route path="/users" element={<div>Users page</div>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(cleanup);

describe('AdminOnlyRoute', () => {
  it('lets an admin through to the page', () => {
    role = 'admin';
    renderAt('/finance/invoices');
    expect(screen.getByText('Invoices page')).toBeTruthy();
    expect(screen.queryByText('Not available')).toBeNull();
  });

  it('turns an operator away from Finance', () => {
    role = 'operator';
    renderAt('/finance/invoices');
    expect(screen.getByRole('heading', { name: 'Not available' })).toBeTruthy();
    expect(screen.getByText(/restricted to administrators/i)).toBeTruthy();
    expect(screen.queryByText('Invoices page')).toBeNull();
  });

  it('turns an operator away from Clients, now that it lives under Finance', () => {
    role = 'operator';
    renderAt('/finance/clients');
    expect(screen.getByRole('heading', { name: 'Not available' })).toBeTruthy();
    expect(screen.queryByText('Clients page')).toBeNull();
  });

  it('turns an operator away from Users', () => {
    role = 'operator';
    renderAt('/users');
    expect(screen.getByRole('heading', { name: 'Not available' })).toBeTruthy();
    expect(screen.queryByText('Users page')).toBeNull();
  });

  it('turns a driver away too', () => {
    role = 'driver';
    renderAt('/finance/invoices');
    expect(screen.getByRole('heading', { name: 'Not available' })).toBeTruthy();
    expect(screen.queryByText('Invoices page')).toBeNull();
  });
});
