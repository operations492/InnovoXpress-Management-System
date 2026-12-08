import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

import { api, type QuoteChangesDto, type QuoteGapsDto } from '@/lib/api';
import { QuotesPage } from '../QuotesPage';

/**
 * Finance → Quotes. The four reports sit behind tabs; only the open one is
 * fetched. No network: every report call is stubbed on `api`.
 */

const RANGE = { from: '2026-11-07', to: '2026-12-07' };

const NO_CHANGES: QuoteChangesDto = {
  groupBy: 'operator',
  ...RANGE,
  rows: [],
  totals: { quotes: 0, changedQuotes: 0, changes: 0, delta: 0 },
};

const NO_GAPS: QuoteGapsDto = { ...RANGE, total: 0, groups: [] };

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/finance/quotes']}>
        <QuotesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.spyOn(api, 'quoteReportChanges').mockResolvedValue(NO_CHANGES);
  vi.spyOn(api, 'quoteReportGaps').mockResolvedValue(NO_GAPS);
  vi.spyOn(api, 'quoteReportVsInvoice').mockResolvedValue({ ...RANGE, clients: [], jobs: [] });
  vi.spyOn(api, 'listSavedQuotes').mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 50 });
  vi.spyOn(api, 'listClients').mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('QuotesPage', () => {
  it('shows the four report tabs and opens on price changes', async () => {
    renderPage();
    const tabs = screen.getAllByRole('tab').map((t) => t.textContent);
    expect(tabs).toEqual(['Price changes', 'Rate card gaps', 'Quote vs invoice', 'Saved quotes']);
    expect(await screen.findByText('No quotes in this period.')).toBeInTheDocument();
    expect(api.quoteReportGaps).not.toHaveBeenCalled();
  });

  it('shows the totals row after the grouped rows', async () => {
    vi.mocked(api.quoteReportChanges).mockResolvedValue({
      ...NO_CHANGES,
      rows: [{ key: 'u1', label: 'Sana Ops', quotes: 4, changedQuotes: 2, changes: 3, delta: -12.5 }],
      totals: { quotes: 4, changedQuotes: 2, changes: 3, delta: -12.5 },
    });
    renderPage();
    const total = (await screen.findByText('Total')).closest('tr')!;
    expect(total.className).toContain('font-semibold');
    expect(within(total).getByText('-$12.50')).toBeInTheDocument();
    expect(screen.getByText('Sana Ops')).toBeInTheDocument();
  });

  it('says every quote matched when there are no rate card gaps', async () => {
    renderPage();
    await userEvent.click(screen.getByRole('tab', { name: 'Rate card gaps' }));
    expect(
      await screen.findByText('Every saved quote in this period matched a rate card.'),
    ).toBeInTheDocument();
    expect(api.quoteReportGaps).toHaveBeenCalledWith(expect.objectContaining({ from: expect.any(String) }));
  });

  it('lists each gap with its count, last quote and fix hint', async () => {
    vi.mocked(api.quoteReportGaps).mockResolvedValue({
      ...RANGE,
      total: 2,
      groups: [
        {
          reasonCode: 'NO_CARD',
          label: 'Customer has no rate card',
          count: 2,
          items: [
            {
              key: 'Jane Doe',
              label: 'Jane Doe',
              hint: 'Create a rate card for Jane Doe.',
              count: 2,
              lastAt: '2026-12-01T15:00:00.000Z',
              lastQuoteId: 'q1',
              lastQuoteRef: 'Q-000042',
            },
          ],
        },
      ],
    });
    renderPage();
    await userEvent.click(screen.getByRole('tab', { name: 'Rate card gaps' }));
    expect(await screen.findByText('Customer has no rate card · 2')).toBeInTheDocument();
    expect(screen.getByText('Create a rate card for Jane Doe.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'last Q-000042' })).toBeInTheDocument();
  });

  it('opens a saved quote from anywhere on its row, not only its button', async () => {
    vi.mocked(api.listSavedQuotes).mockResolvedValue({
      rows: [
        {
          id: 'q7',
          ref: 'Q-000123',
          version: 2,
          isCurrent: true,
          consignmentId: null,
          orderNo: null,
          fromQuickQuote: true,
          clientName: 'Jane Doe',
          serviceLevelName: 'Expedite',
          dropPostcode: 'L5B 1M2',
          match: 'MATCHED',
          matchMessage: null,
          total: 113,
          cardTotal: 113,
          changeCount: 0,
          createdAt: '2026-12-01T15:00:00.000Z',
          createdBy: 'Sana Ops',
        },
      ],
      total: 1,
      page: 1,
      pageSize: 50,
    });
    // Left loading, so the modal shows the title it was opened with.
    const getQuote = vi.spyOn(api, 'getQuote').mockImplementation(() => new Promise(() => {}));
    renderPage();
    await userEvent.click(screen.getByRole('tab', { name: 'Saved quotes' }));
    await userEvent.click(await screen.findByText('L5B 1M2'));
    expect(await screen.findByText('Quote Q-000123 v2')).toBeInTheDocument();
    expect(getQuote).toHaveBeenCalledWith('q7');
  });

  it('carries the waiting note on quote vs invoice', async () => {
    renderPage();
    await userEvent.click(screen.getByRole('tab', { name: 'Quote vs invoice' }));
    expect(
      await screen.findByText('Quoted totals leave waiting out; invoiced totals include it.'),
    ).toBeInTheDocument();
    await waitFor(() => expect(api.quoteReportVsInvoice).toHaveBeenCalled());
  });
});
