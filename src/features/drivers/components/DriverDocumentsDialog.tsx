/**
 * The driver's photo and ID card.
 *
 * A picked file is only staged: it shows in its slot marked "Not saved" and
 * nothing reaches Storage until the operator presses Save. Remove is staged the
 * same way: the saved document greys out marked "Will be removed" and is only
 * deleted on Save. Closing without saving throws away both. Save runs the
 * removals first, then uploads the staged documents, one at a time, each upload
 * replacing whatever was there; anything that fails stays staged or marked so
 * Save can be pressed again. The links are short-lived signed URLs, so this
 * fetches them fresh when it opens rather than holding one from an earlier render.
 */
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { Button, Modal } from '@/ui';
import { useDriverActions } from '../hooks/useDriverActions';
import { DriverDocSlot, prepareDriverDoc } from './DriverDocSlot';
import type { Driver, DriverDocKind } from '@/domain/driver';

interface DriverDocumentsDialogProps {
  open: boolean;
  driver: Driver;
  canEdit: boolean;
  onClose: () => void;
}

const SLOTS: Array<{ kind: DriverDocKind; label: string; hint: string }> = [
  { kind: 'photo', label: 'Driver photo', hint: 'Shown on the map and the roster.' },
  { kind: 'id-card', label: 'ID card / licence', hint: 'Stored privately; viewable here.' },
];

export function DriverDocumentsDialog({
  open,
  driver,
  canEdit,
  onClose,
}: DriverDocumentsDialogProps) {
  const actions = useDriverActions();
  /** Picked files waiting for Save. */
  const [pending, setPending] = useState<Partial<Record<DriverDocKind, File>>>({});
  /** Blob URLs previewing the staged files. */
  const [previews, setPreviews] = useState<Partial<Record<DriverDocKind, string>>>({});
  /** Saved documents marked for deletion on Save. */
  const [removals, setRemovals] = useState<Partial<Record<DriverDocKind, true>>>({});
  const [saving, setSaving] = useState(false);
  /** The slot Save is working on right now, and what its button should say. */
  const [busy, setBusy] = useState<{ kind: DriverDocKind; label: string } | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  // Mirror of the live blob URLs, mutated in place (never reassigned) so the
  // unmount cleanup below sees the latest set and revokes every one of them.
  const blobs = useRef<Partial<Record<DriverDocKind, string>>>({});

  useEffect(() => {
    const live = blobs.current;
    return () => {
      for (const url of Object.values(live)) if (url) URL.revokeObjectURL(url);
    };
  }, []);

  const docs = useQuery({
    queryKey: ['drivers', driver.id, 'documents'],
    queryFn: () => api.driverDocuments(driver.id),
    enabled: open,
    // Signed links expire; never serve one from cache on reopen.
    staleTime: 0,
    gcTime: 0,
  });

  const urlFor = (kind: DriverDocKind) =>
    kind === 'photo' ? docs.data?.photoUrl : docs.data?.idCardUrl;

  /** Swap the preview for one slot, revoking the blob it replaces (that slot's only). */
  const setPreview = (kind: DriverDocKind, url?: string) => {
    const old = blobs.current[kind];
    if (old) URL.revokeObjectURL(old);
    if (url) blobs.current[kind] = url;
    else delete blobs.current[kind];
    setPreviews({ ...blobs.current });
  };

  const clearRemoval = (kind: DriverDocKind) => {
    setRemovals((r) => {
      const next = { ...r };
      delete next[kind];
      return next;
    });
  };

  /** Stage a picked file — nothing is uploaded until Save. */
  const pick = async (kind: DriverDocKind, file: File) => {
    const ready = await prepareDriverDoc(file);
    if (typeof ready === 'string') {
      setPickError(ready);
      return;
    }
    setPickError(null);
    // A new file replaces the saved one anyway, so it supersedes a pending removal.
    clearRemoval(kind);
    setPending((p) => ({ ...p, [kind]: ready }));
    setPreview(kind, URL.createObjectURL(ready));
  };

  const unstage = (kind: DriverDocKind) => {
    setPending((p) => {
      const next = { ...p };
      delete next[kind];
      return next;
    });
    setPreview(kind, undefined);
  };

  /** Mark the saved document for deletion on Save, dropping any file staged in its place. */
  const markRemoval = (kind: DriverDocKind) => {
    unstage(kind);
    setRemovals((r) => ({ ...r, [kind]: true }));
  };

  /** Closing without saving discards whatever is staged or marked for removal. */
  const close = () => {
    for (const url of Object.values(blobs.current)) if (url) URL.revokeObjectURL(url);
    for (const kind of Object.keys(blobs.current) as DriverDocKind[]) delete blobs.current[kind];
    setPreviews({});
    setPending({});
    setRemovals({});
    setPickError(null);
    onClose();
  };

  const stagedKinds = SLOTS.map((s) => s.kind).filter((kind) => pending[kind]);
  const removedKinds = SLOTS.map((s) => s.kind).filter((kind) => removals[kind]);
  const hasChanges = stagedKinds.length > 0 || removedKinds.length > 0;

  /**
   * Delete each marked document, then upload each staged one, in turn. The
   * hook toasts each outcome; a failure stays marked or staged and the dialog
   * stays open so Save can be retried.
   */
  const save = async () => {
    if (!hasChanges) return;
    setSaving(true);
    const removed: DriverDocKind[] = [];
    for (const kind of removedKinds) {
      setBusy({ kind, label: 'Removing…' });
      const gone = await actions.removeDocument(driver, kind);
      if (gone) removed.push(kind);
    }
    const done: DriverDocKind[] = [];
    for (const kind of stagedKinds) {
      const file = pending[kind];
      if (!file) continue;
      setBusy({ kind, label: 'Uploading…' });
      const saved = await actions.upload(driver, kind, file);
      if (saved) done.push(kind);
    }
    setBusy(null);
    // Refetch before dropping the previews and removal marks, so a slot never
    // flashes the old signed link — a deleted file, or the one just replaced.
    await docs.refetch();
    for (const kind of removed) clearRemoval(kind);
    for (const kind of done) unstage(kind);
    setSaving(false);
    if (removed.length === removedKinds.length && done.length === stagedKinds.length) close();
  };

  return (
    <Modal
      open={open}
      title={`${driver.name} — documents`}
      onClose={close}
      width={560}
      footer={
        canEdit ? (
          <>
            <Button variant="utility" size="sm" disabled={saving} onClick={close}>
              Close
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={!hasChanges || saving}
              onClick={() => void save()}
            >
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </>
        ) : undefined
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {SLOTS.map(({ kind, label, hint }) => (
          <DriverDocSlot
            key={kind}
            kind={kind}
            label={label}
            hint={
              removals[kind]
                ? 'Removed when you save.'
                : pending[kind]
                  ? 'Not saved yet — uploads when you save.'
                  : hint
            }
            // A slot marked for removal keeps showing the saved file; the slot greys it.
            src={removals[kind] ? urlFor(kind) : (previews[kind] ?? urlFor(kind))}
            loading={docs.isPending && !previews[kind]}
            staged={!!pending[kind]}
            removing={!!removals[kind]}
            onPick={canEdit ? (f) => void pick(kind, f) : undefined}
            onRemove={canEdit ? () => markRemoval(kind) : undefined}
            onUndo={() => {
              unstage(kind);
              clearRemoval(kind);
            }}
            disabled={saving}
            busyLabel={busy?.kind === kind ? busy.label : null}
          />
        ))}
      </div>

      {pickError && (
        <p role="alert" className="mt-3 text-xs text-danger">
          {pickError}
        </p>
      )}

      <p className="mt-4 text-xs text-muted-foreground">
        PNG, JPEG (including JFIF) or WebP, up to 10 MB.
      </p>
    </Modal>
  );
}
