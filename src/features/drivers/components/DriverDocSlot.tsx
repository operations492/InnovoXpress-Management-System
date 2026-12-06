/**
 * One driver document — the photo or the ID card — as a framed preview with its
 * pick / undo / view controls. Shared by the Edit driver dialog and the
 * documents-only dialog so both behave the same way.
 *
 * - **A picked file is only staged.** The parent keeps it, this slot shows it
 *   with a "Not saved" tag, and nothing reaches Storage until the operator
 *   presses Save. Closing without saving throws it away.
 * - **Remove is staged the same way.** It greys the saved picture out under a
 *   "Will be removed" tag; Save deletes it, Undo or closing keeps it.
 * - **The whole picture is always visible.** A fixed 4:3 frame with
 *   `object-contain` letterboxes a portrait selfie and a landscape licence
 *   alike; `object-cover` cropped heads and card edges off.
 * - **Clicking the picture opens it full size**, with a way out to a new tab
 *   for zooming or printing.
 *
 * No width or height is enforced on upload: phone photos and scans arrive in
 * every shape, and refusing them by dimension would only block real documents.
 */
import { useRef, useState } from 'react';
import { Badge, Button, Icon, Modal } from '@/ui';
import { cn } from '@/lib/utils';
import type { DriverDocKind } from '@/domain/driver';

/** Mirrors the server's `DRIVER_DOCS_MAX_BYTES` default (10 MB). The server still decides. */
export const DRIVER_DOC_MAX_BYTES = 10 * 1024 * 1024;

/**
 * Extensions as well as types, because some systems report a `.jfif` file
 * (JPEG inside) with no type at all, and the picker would then hide it.
 */
export const DRIVER_DOC_ACCEPT =
  'image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.jfif,.pjpeg,.pjp,.webp';

/**
 * Check a picked file before staging it, and label it by its bytes.
 *
 * The server refuses any declared type other than image/png, image/jpeg or
 * image/webp before it looks at the bytes, and a `.jfif` can arrive typed ""
 * or "image/pjpeg" — so a file that *is* a JPEG by content is re-wrapped as
 * image/jpeg here rather than bounced. Returns the file to stage, or the
 * reason it cannot be.
 */
export async function prepareDriverDoc(file: File): Promise<File | string> {
  if (file.size > DRIVER_DOC_MAX_BYTES) {
    return `That file is ${(file.size / 1_048_576).toFixed(1)} MB; the limit is 10 MB.`;
  }
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const type = sniff(head);
  if (!type) return 'That file is not a PNG, JPEG or WebP image.';
  return file.type === type
    ? file
    : new File([file], file.name, { type, lastModified: file.lastModified });
}

function sniff(b: Uint8Array): string | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    return 'image/png';
  }
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

const ascii = (b: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...b.subarray(from, to));

interface DriverDocSlotProps {
  kind: DriverDocKind;
  label: string;
  /** The line under the frame. */
  hint: string;
  /** What to show: the staged preview when there is one, else the saved signed URL. */
  src: string | null | undefined;
  /** The saved documents are still loading. */
  loading?: boolean;
  /** A picked file is waiting for Save. */
  staged?: boolean;
  /** Omit to make the slot view-only. */
  onPick?: (file: File) => void;
  /** The saved document is marked for removal when the operator saves. */
  removing?: boolean;
  /** Mark the saved document for removal. Offered only while a saved one shows. */
  onRemove?: () => void;
  /** Drop the staged file or the pending removal, and show the saved one again. */
  onUndo?: () => void;
  disabled?: boolean;
  /** Replaces the pick button's text while this slot is saving, e.g. "Uploading…". */
  busyLabel?: string | null;
}

export function DriverDocSlot({
  kind,
  label,
  hint,
  src,
  loading,
  staged,
  removing,
  onPick,
  onRemove,
  onUndo,
  disabled,
  busyLabel,
}: DriverDocSlotProps) {
  const [viewing, setViewing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const url = src ?? null;

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <span className="flex min-h-5 items-center gap-2 text-xs font-medium text-muted-foreground">
        {label}
        {staged && <Badge tone="warning">Not saved</Badge>}
        {removing && <Badge tone="danger">Will be removed</Badge>}
      </span>

      <div
        className={cn(
          'relative grid aspect-[4/3] place-items-center overflow-hidden rounded-md border bg-muted/40',
          !url && 'border-dashed',
        )}
      >
        {loading ? (
          <span className="text-xs text-muted-foreground">Loading…</span>
        ) : url ? (
          // The image is absolutely placed inside an absolutely placed button so
          // its 100% height resolves against a definite box in every browser.
          <button
            type="button"
            onClick={() => setViewing(true)}
            className="absolute inset-0 cursor-zoom-in focus-visible:outline-2 focus-visible:outline-ring"
            aria-label={`View ${label} full size`}
            title="View full size"
          >
            <img
              src={url}
              alt={label}
              className={cn(
                'absolute inset-0 size-full object-contain',
                removing && 'opacity-35 grayscale',
              )}
            />
            <span className="pointer-events-none absolute right-1.5 bottom-1.5 flex items-center gap-1 rounded bg-background/85 px-1.5 py-0.5 text-[10px] font-medium text-foreground shadow-xs">
              <Icon name="search" size={11} />
              View
            </span>
          </button>
        ) : (
          <span className="flex flex-col items-center gap-1 text-muted-foreground">
            <Icon name={kind === 'photo' ? 'user' : 'receipt'} size={20} />
            <span className="text-xs">Nothing uploaded</span>
          </span>
        )}
      </div>

      <p className="text-xs text-muted-foreground">{hint}</p>

      {onPick && (
        <>
          <input
            ref={input}
            type="file"
            accept={DRIVER_DOC_ACCEPT}
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              // Clear first, so picking the same file again still fires onChange.
              e.target.value = '';
              if (file) onPick(file);
            }}
          />
          <div className="flex gap-2">
            <Button
              variant="utility"
              size="sm"
              className="flex-1"
              disabled={disabled}
              onClick={() => input.current?.click()}
            >
              {busyLabel ?? (url ? 'Replace' : 'Upload')}
            </Button>
            {(staged || removing) && onUndo ? (
              <Button variant="ghost" size="sm" disabled={disabled} onClick={onUndo}>
                Undo
              </Button>
            ) : url && onRemove ? (
              <Button
                variant="ghost"
                size="sm"
                className="text-danger"
                disabled={disabled}
                onClick={onRemove}
              >
                Remove
              </Button>
            ) : null}
          </div>
        </>
      )}

      {url && (
        <Modal
          open={viewing}
          onClose={() => setViewing(false)}
          title={
            staged ? `${label} (not saved yet)` : removing ? `${label} (will be removed)` : label
          }
          width={960}
          footer={
            <>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => window.open(url, '_blank', 'noopener,noreferrer')}
              >
                Open in new tab
              </Button>
              <Button variant="utility" size="sm" onClick={() => setViewing(false)}>
                Close
              </Button>
            </>
          }
        >
          {/* The height cap is the window less the modal's margins, title and
              footer (~14rem, measured), so the whole picture fits without the body
              scrolling. A flat 75dvh plus that chrome overflowed and cut the
              bottom off — the very fault this viewer exists to avoid. */}
          <div className="grid place-items-center py-2">
            <img
              src={url}
              alt={label}
              className="max-h-[calc(100dvh-15rem)] w-auto max-w-full rounded-md object-contain"
            />
          </div>
        </Modal>
      )}
    </div>
  );
}
