/*
 * The client's signature spots: both kinds listed in edit mode only, an
 * uploaded sample opens the editor on it, and Remove asks first.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '@/components/Toast';
import type { Client } from '@/domain/client';
import type { SignatureTemplateDto } from '@/lib/api';

const listSignatureTemplates = vi.fn();
const uploadSignatureSample = vi.fn();
const deleteSignatureTemplate = vi.fn();

vi.mock('@/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...real,
    api: {
      listSignatureTemplates: (...a: unknown[]) => listSignatureTemplates(...a),
      uploadSignatureSample: (...a: unknown[]) => uploadSignatureSample(...a),
      deleteSignatureTemplate: (...a: unknown[]) => deleteSignatureTemplate(...a),
    },
  };
});

vi.mock('../components/SignatureSpotsEditor', () => ({
  SignatureSpotsEditor: (p: { open: boolean; fileUrl: string | null }) =>
    p.open ? <div data-testid="editor">file:{p.fileUrl}</div> : null,
}));

import { ClientFormDialog } from '../components/ClientFormDialog';

const CLIENT = { id: 'c-1', name: 'Acme', code: 'ACM', email: null, ccEmails: [], address: null } as unknown as Client;

const BOL: SignatureTemplateDto = {
  kind: 'BILL_OF_LADING',
  fields: [{ leg: 'DELIVERY', field: 'SIGNATURE', page: 0, x: 0.1, y: 0.8, w: 0.3, h: 0.05 }],
  sampleUrl: 'https://files/bol-sample.pdf',
  sampleMime: 'application/pdf',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

function renderDialog(mode: 'create' | 'edit') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <ClientFormDialog
          open
          mode={mode}
          client={mode === 'edit' ? CLIENT : null}
          onClose={() => {}}
          onCreate={async () => null}
          onUpdate={async () => null}
        />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  listSignatureTemplates.mockResolvedValue([BOL]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ClientFormDialog signature spots', () => {
  it('is absent when creating a client', async () => {
    renderDialog('create');
    expect(await screen.findByText('New client')).toBeTruthy();
    expect(screen.queryByText('Signature spots')).toBeNull();
    expect(listSignatureTemplates).not.toHaveBeenCalled();
  });

  it('summarises each kind and opens the editor on an uploaded sample', async () => {
    const RL: SignatureTemplateDto = { ...BOL, kind: 'RELEASE_LETTER', fields: [], sampleUrl: 'https://files/rl.png' };
    uploadSignatureSample.mockResolvedValue(RL);
    renderDialog('edit');

    expect(await screen.findByText('Delivery: signature')).toBeTruthy();
    expect(screen.getByText('Not set — a signature page is added at the end')).toBeTruthy();

    const file = new File(['x'], 'rl.png', { type: 'image/png' });
    await userEvent.upload(screen.getByLabelText('Release letter sample'), file);

    await waitFor(() =>
      expect(uploadSignatureSample).toHaveBeenCalledWith('c-1', 'RELEASE_LETTER', file),
    );
    expect(await screen.findByText('file:https://files/rl.png')).toBeTruthy();
  });

  it('removes a template after confirming', async () => {
    deleteSignatureTemplate.mockResolvedValue(undefined);
    renderDialog('edit');

    await screen.findByText('Delivery: signature');
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(deleteSignatureTemplate).not.toHaveBeenCalled();
    await screen.findByText('Remove signature spots?');
    const buttons = screen.getAllByRole('button', { name: 'Remove' });
    await userEvent.click(buttons[buttons.length - 1]);
    await waitFor(() =>
      expect(deleteSignatureTemplate).toHaveBeenCalledWith('c-1', 'BILL_OF_LADING'),
    );
  });
});
