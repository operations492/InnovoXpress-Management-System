import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { makeTask } from '@/test/factory';
import { ChangeStatusModal } from '../components/ChangeStatusModal';

/**
 * The status window's "Unassigned — remove X" choice. Detaching a driver is an
 * ASSIGNMENT edge, so it exists only when the page passes `unassign`, and Save
 * routes it to `onUnassign` — never to `onSave`, which only moves an order forward.
 */

const assigned = makeTask({ id: 't1', status: 'ASSIGNED', driver: 'Bilal', driverAssigned: true });

describe('ChangeStatusModal — unassign', () => {
  it('offers no unassign choice when the prop is not passed', () => {
    render(<ChangeStatusModal open task={assigned} onClose={vi.fn()} onSave={vi.fn()} />);

    expect(screen.queryByRole('button', { name: /remove bilal/i })).not.toBeInTheDocument();
  });

  it('shows "Unassigned — remove Bilal" when the prop is passed', () => {
    render(
      <ChangeStatusModal
        open
        task={assigned}
        onClose={vi.fn()}
        onSave={vi.fn()}
        unassign={{ driverName: 'Bilal', onUnassign: vi.fn() }}
      />,
    );

    const row = screen.getByRole('button', { name: /remove bilal from this order/i });
    expect(within(row).getByText('Unassigned')).toBeInTheDocument();
  });

  it('routes Save to onUnassign, not onSave, and closes on success', async () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    const onUnassign = vi.fn().mockResolvedValue(undefined);
    render(
      <ChangeStatusModal
        open
        task={assigned}
        onClose={onClose}
        onSave={onSave}
        unassign={{ driverName: 'Bilal', onUnassign }}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: /remove bilal/i }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onUnassign).toHaveBeenCalledTimes(1));
    expect(onSave).not.toHaveBeenCalled();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('keeps the window open and shows the refusal when unassigning fails', async () => {
    const onClose = vi.fn();
    const onUnassign = vi.fn().mockRejectedValue(new Error('Driver has already started this job'));
    render(
      <ChangeStatusModal
        open
        task={assigned}
        onClose={onClose}
        onSave={vi.fn()}
        unassign={{ driverName: 'Bilal', onUnassign }}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: /remove bilal/i }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Driver has already started this job');
    expect(onClose).not.toHaveBeenCalled();
  });
});
