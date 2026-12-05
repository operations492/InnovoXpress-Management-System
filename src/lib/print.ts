/**
 * Opening a generated PDF for printing.
 *
 * These have to go through `fetch` rather than a plain `<a href>` or
 * `window.open`: the endpoints require the Authorization header, and a bare
 * navigation would arrive unauthenticated and render a 401 envelope in a tab.
 * So the bytes are fetched, wrapped in a blob URL, and handed to a new tab —
 * which gives the operator the browser's own print dialog, paper size and all.
 */

export async function openPdfInTab(load: () => Promise<Blob>): Promise<void> {
  // Open the tab FIRST, synchronously, while still inside the click. A tab opened
  // after an `await` is no longer tied to the user's gesture, and pop-up blockers
  // refuse it — which is why printing used to "often" fail.
  //
  // No 'noopener' feature here: with it, window.open returns null even when the
  // tab DID open, which reported a blocked pop-up on every successful print. The
  // handle is needed to point the tab at the PDF; the opener link is cut by hand.
  const win = window.open('', '_blank');
  if (!win) {
    throw new Error('Your browser blocked the pop-up — allow pop-ups for this site to print');
  }
  win.opener = null;
  try {
    win.document.title = 'Preparing document…';
    win.document.body.textContent = 'Preparing document…';
  } catch {
    /* cosmetic only */
  }

  let url: string;
  try {
    url = URL.createObjectURL(await load());
  } catch (e) {
    win.close(); // don't leave an empty tab behind when the PDF could not be made
    throw e;
  }
  win.location.href = url;

  // Revoked on a timer rather than immediately: the new tab still has to load it.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Fire-and-forget variant for menu items, reporting failure through a toast. */
export function printDocument(load: () => Promise<Blob>, onError: (message: string) => void) {
  void openPdfInTab(load).catch((e: unknown) =>
    onError(e instanceof Error ? e.message : 'Could not generate the document'),
  );
}
