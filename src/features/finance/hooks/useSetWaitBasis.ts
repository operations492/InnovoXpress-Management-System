import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, type WaitBasisDto } from '@/lib/api';
import { useToast } from '@/components/Toast';

/**
 * Switch the waiting stop of a job that is not on an invoice yet.
 *
 * The pick list is read again (free: no pricing in it) and the job's price is
 * forgotten, so a ticked job is priced again the new way. Distance is stored on
 * the order, so that re-price costs no routing call.
 */
export function useSetWaitBasis(forget: (id: string) => void) {
  const qc = useQueryClient();
  const { flash } = useToast();
  return useMutation({
    mutationFn: (v: { id: string; basis: WaitBasisDto }) => api.setWaitBasis(v.id, v.basis),
    onSuccess: async (_r, v) => {
      await qc.invalidateQueries({ queryKey: ['invoiceCandidates'] });
      forget(v.id);
      flash(v.basis === 'PICKUP' ? 'Waiting now billed at pickup' : 'Waiting now billed at drop-off');
    },
    onError: (e: Error) => flash(e.message),
  });
}
