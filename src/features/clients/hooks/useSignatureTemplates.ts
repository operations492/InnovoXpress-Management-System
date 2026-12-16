import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useToast } from '@/components/Toast';
import { api, ApiError } from '@/lib/api';
import type { OrderDocumentKind, SignatureTemplateDto } from '@/lib/api';

import type { SignatureField } from '../components/signatureSpots';

function reason(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return 'Unknown error';
}

export const signatureTemplatesKey = (clientId: string) =>
  ['clients', clientId, 'signature-templates'] as const;

/**
 * A client's saved signature spots, per document kind. The sample urls are
 * signed and short-lived, so the list is never served stale.
 *
 * Mutations invalidate the list and every `['consignment', …]` query — an order
 * document's `signatureTemplate` summary comes from the same rows. Toasts fire
 * only once the server has answered; each call resolves to the saved template
 * (or true for a removal), or null/false on failure.
 */
export function useSignatureTemplates(
  clientId: string | null,
  clientName = 'this client',
  opts: { enabled?: boolean } = {},
) {
  const qc = useQueryClient();
  const { flash } = useToast();

  const query = useQuery({
    queryKey: signatureTemplatesKey(clientId ?? ''),
    queryFn: () => api.listSignatureTemplates(clientId as string),
    enabled: !!clientId && opts.enabled !== false,
    staleTime: 0,
  });

  const invalidate = async () => {
    if (!clientId) return;
    await Promise.all([
      qc.invalidateQueries({ queryKey: signatureTemplatesKey(clientId) }),
      qc.invalidateQueries({ queryKey: ['consignment'] }),
    ]);
  };

  const saveM = useMutation({
    mutationFn: (v: {
      kind: OrderDocumentKind;
      fields: SignatureField[];
      sampleFromDocumentId?: string;
    }) =>
      api.saveSignatureTemplate(clientId as string, v.kind, {
        fields: v.fields,
        ...(v.sampleFromDocumentId ? { sampleFromDocumentId: v.sampleFromDocumentId } : {}),
      }),
    onSuccess: invalidate,
  });

  const uploadM = useMutation({
    mutationFn: (v: { kind: OrderDocumentKind; file: File }) =>
      api.uploadSignatureSample(clientId as string, v.kind, v.file),
    onSuccess: invalidate,
  });

  const removeM = useMutation({
    mutationFn: (kind: OrderDocumentKind) => api.deleteSignatureTemplate(clientId as string, kind),
    onSuccess: invalidate,
  });

  const { mutateAsync: saveAsync } = saveM;
  const { mutateAsync: uploadAsync } = uploadM;
  const { mutateAsync: removeAsync } = removeM;

  const actions = useMemo(
    () => ({
      save: async (
        kind: OrderDocumentKind,
        fields: SignatureField[],
        sampleFromDocumentId?: string,
      ): Promise<SignatureTemplateDto | null> => {
        try {
          const saved = await saveAsync({ kind, fields, sampleFromDocumentId });
          flash(`Signature spots saved for ${clientName}`);
          return saved;
        } catch (e) {
          flash(`Could not save signature spots: ${reason(e)}`);
          return null;
        }
      },

      uploadSample: async (kind: OrderDocumentKind, file: File): Promise<SignatureTemplateDto | null> => {
        try {
          return await uploadAsync({ kind, file });
        } catch (e) {
          flash(`Could not upload the sample: ${reason(e)}`);
          return null;
        }
      },

      remove: async (kind: OrderDocumentKind): Promise<boolean> => {
        try {
          await removeAsync(kind);
          flash('Signature spots removed');
          return true;
        } catch (e) {
          flash(`Could not remove signature spots: ${reason(e)}`);
          return false;
        }
      },
    }),
    [saveAsync, uploadAsync, removeAsync, flash, clientName],
  );

  return {
    templates: query.data ?? [],
    isLoading: query.isPending && !!clientId,
    refetch: query.refetch,
    saving: saveM.isPending,
    uploading: uploadM.isPending,
    removing: removeM.isPending,
    ...actions,
  };
}
