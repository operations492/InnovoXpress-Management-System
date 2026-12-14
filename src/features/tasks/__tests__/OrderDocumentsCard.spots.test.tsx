/*
 * Signature spots on the order's paperwork: a saved template reads as such and
 * edits on its own sample; a sign-ticked document without one offers
 * "Mark spots" on this order's file, which the save names as the sample.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '@/components/Toast';
import type { OrderDocumentDto, SignatureTemplateDto } from '@/lib/api';

const orderDocuments = vi.fn();
const listSignatureTemplates = vi.fn();
const saveSignatureTemplate = vi.fn();

vi.mock('@/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...real,
    api: {
      orderDocuments: (...a: unknown[]) => orderDocuments(...a),
      listSignatureTemplates: (...a: unknown[]) => listSignatureTemplates(...a),
      saveSignatureTemplate: (...a: unknown[]) => saveSignatureTemplate(...a),
    },
  };
});

// The real editor renders the PDF; here only what it was opened on matters.
vi.mock('@/features/clients/components/SignatureSpotsEditor', () => ({
  SignatureSpotsEditor: (p: {
    open: boolean;
    fileUrl: string | null;
    initialFields: unknown[];
    onSave: (f: unknown[]) => void;
  }) =>
    p.open ? (
      <div data-testid="editor">
        <span>file:{p.fileUrl}</span>
        <span>fields:{p.initialFields.length}</span>
        <button onClick={() => p.onSave([])}>save spots</button>
      </div>
    ) : null,
}));

import { OrderDocumentsCard } from '../components/OrderDocumentsCard';

function doc(over: Partial<OrderDocumentDto>): OrderDocumentDto {
  return {
    id: 'doc-1',
    kind: 'BILL_OF_LADING',
    label: 'BOL',
    mime: 'application/pdf',
    bytes: 100,
    url: 'https://files/bol.pdf',
    showAtPickup: false,
    showAtDelivery: true,
    signAtPickup: false,
    signAtDelivery: true,
    createdAt: '2026-12-01T10:00:00.000Z',
    signatures: [],
    signatureTemplate: null,
    ...over,
  };
}

const TEMPLATE: SignatureTemplateDto = {
  kind: 'BILL_OF_LADING',
  fields: [{ leg: 'DELIVERY', field: 'SIGNATURE', page: 0, x: 0.1, y: 0.8, w: 0.3, h: 0.05 }],
  sampleUrl: 'https://files/sample.pdf',
  sampleMime: 'application/pdf',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

function renderCard() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <OrderDocumentsCard consignmentId="o-1" status="ASSIGNED" clientId="c-1" clientName="Acme" />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  saveSignatureTemplate.mockResolvedValue(TEMPLATE);
  listSignatureTemplates.mockResolvedValue([TEMPLATE]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('OrderDocumentsCard signature spots', () => {
  it('offers Mark spots on a sign-ticked document and saves it as the sample', async () => {
    orderDocuments.mockResolvedValue({ consignmentId: 'o-1', leg: null, documents: [doc({})] });
    renderCard();

    expect(
      await screen.findByText(/No signature spots — a signature page is added at the end/),
    ).toBeTruthy();
    expect(listSignatureTemplates).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Mark spots' }));
    expect(screen.getByText('file:https://files/bol.pdf')).toBeTruthy();
    expect(screen.getByText('fields:0')).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'save spots' }));
    await waitFor(() =>
      expect(saveSignatureTemplate).toHaveBeenCalledWith('c-1', 'BILL_OF_LADING', {
        fields: [],
        sampleFromDocumentId: 'doc-1',
      }),
    );
    expect(await screen.findByText('Signature spots saved for Acme')).toBeTruthy();
  });

  it('edits a saved template on its own sample', async () => {
    orderDocuments.mockResolvedValue({
      consignmentId: 'o-1',
      leg: null,
      documents: [
        doc({
          signatureTemplate: { fieldCount: 1, legs: ['DELIVERY'], updatedAt: TEMPLATE.updatedAt },
        }),
      ],
    });
    renderCard();

    expect(await screen.findByText(/Signature spots saved for this client/)).toBeTruthy();
    const edit = screen.getByRole('button', { name: 'Edit' });
    await waitFor(() => expect((edit as HTMLButtonElement).disabled).toBe(false));
    await userEvent.click(edit);

    expect(screen.getByText('file:https://files/sample.pdf')).toBeTruthy();
    expect(screen.getByText('fields:1')).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'save spots' }));
    await waitFor(() =>
      expect(saveSignatureTemplate).toHaveBeenCalledWith('c-1', 'BILL_OF_LADING', { fields: [] }),
    );
  });

  it('shows nothing for an unsigned document, and names the signer', async () => {
    orderDocuments.mockResolvedValue({
      consignmentId: 'o-1',
      leg: null,
      documents: [
        doc({
          signAtDelivery: false,
          signatures: [
            {
              leg: 'PICKUP',
              capturedAt: '2026-12-01T12:00:00.000Z',
              signatureUrl: null,
              signedUrl: null,
              signerName: 'Sam Lee',
            },
          ],
        }),
      ],
    });
    renderCard();

    expect(await screen.findByText(/Signed at pickup by Sam Lee/)).toBeTruthy();
    expect(screen.queryByText(/signature spots/i)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Mark spots' })).toBeNull();
  });
});
