/**
 * One rate card, viewed and edited in place from anywhere (an invoice line, a
 * quote) without leaving the page the operator is on.
 *
 * It is the routed editor in embedded mode: the same four steps, the same
 * save/remove rules, but its selection is local, nothing in it navigates, and
 * the dialog's own X / Esc / overlay close through the editor's
 * unsaved-changes guard rather than around it.
 *
 * Deliberately light: no map, because Leaflet's panes sit above Radix's
 * z-index and a map inside a dialog lands behind it.
 */
import { useCallback, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Modal } from '@/ui';
import { api } from '@/lib/api';
import { RateCardEditor } from '../../RateCardEditorPage';

export function RateCardDialog({
  cardId,
  open = true,
  onClose,
}: {
  cardId: string;
  /** Defaults to true, so a caller may also mount it only while it should show. */
  open?: boolean;
  onClose: () => void;
}) {
  // Same key as the editor's own read, so this costs no second request.
  const card = useQuery({
    queryKey: ['rateCard', cardId],
    queryFn: () => api.getRateCard(cardId),
    enabled: open && !!cardId,
  });

  /** The editor's guarded close while it is mounted; null before it has data. */
  const guardedClose = useRef<(() => void) | null>(null);
  const registerCloseGuard = useCallback((close: (() => void) | null) => {
    guardedClose.current = close;
  }, []);

  const requestClose = () => {
    if (guardedClose.current) guardedClose.current();
    else onClose();
  };

  return (
    <Modal open={open} onClose={requestClose} width={1280} title={card.data?.name ?? 'Rate card'}>
      {/* Cancels the modal body's padding (the editor brings its own) and gives
          the editor a real height, so its xl four-column layout fills the
          dialog and each step scrolls inside itself as it does on the page. */}
      {/* Radix unmounts this when the dialog closes, so every opening starts
          from what is saved — no `open &&` here, or the exit animation goes blank. */}
      <div className="-mx-4 -my-4 h-[calc(90vh-4.5rem)] sm:-mx-5 max-sm:h-[calc(94dvh-4.5rem)]">
        <RateCardEditor
          cardId={cardId}
          embedded
          onClose={onClose}
          registerCloseGuard={registerCloseGuard}
        />
      </div>
    </Modal>
  );
}
