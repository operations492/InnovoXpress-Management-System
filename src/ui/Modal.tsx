/**
 * App modal shell. Wraps the shadcn/ui Dialog (Radix) — which already ships the
 * scrim, Esc-to-close, focus trap, scroll lock, and correct nested-dialog
 * stacking — and adapts it to the app's `open / onClose / title / tabs / footer /
 * width` prop API.
 */
import type { CSSProperties, ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';

interface ModalProps {
  open: boolean;
  title?: ReactNode;
  onClose: () => void;
  width?: number;
  tabs?: ReactNode;
  footer?: ReactNode;
  children?: ReactNode;
}

export function Modal({ open, title, onClose, width, tabs, footer, children }: ModalProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <DialogContent
        style={{ '--mw': `${width ?? 640}px` } as CSSProperties}
        // Phones: a bottom sheet, full width — a short confirmation stays short,
        // a long form grows to nearly the whole screen. dvh, not vh, so the
        // browser's address bar and keyboard are allowed for.
        className="flex max-h-[90vh] flex-col gap-0 overflow-hidden p-0 max-sm:top-auto max-sm:bottom-0 max-sm:max-h-[94dvh] max-sm:max-w-full max-sm:translate-y-0 max-sm:rounded-b-none sm:max-w-[var(--mw)]"
      >
        {/*
          `shrink-0` on the header, tabs and footer is load-bearing, not tidiness.
          A flex item defaults to `flex-shrink: 1`, so once tall content hits the
          `max-h-[90vh]` cap, flexbox takes the shortfall out of EVERY shrinkable
          child — the title gets squashed and, because the shell is
          `overflow-hidden`, clipped rather than scrolled. The body below is the
          only thing that should give, which is exactly what its
          `min-h-0 flex-1 overflow-auto` is for.
        */}
        {/*
          The header owns a real bottom edge, and that is not decoration either.
          With `pb-0` the scrolling body began flush against the title with no
          gap and no boundary, so a card heading sliding past looked glued to the
          dialog's own heading — two bold lines 2px apart, reading as one broken
          element. Content needs somewhere visible to disappear INTO.

          When tabs are present they provide that edge themselves, so the border
          moves down to them rather than sitting between the title and its tabs.
        */}
        <DialogHeader className={cn('shrink-0 px-4 pt-4 sm:px-5', tabs ? 'pb-0' : 'border-b pb-3')}>
          <DialogTitle className={cn('font-display', !title && 'sr-only')}>{title ?? 'Dialog'}</DialogTitle>
        </DialogHeader>
        {tabs && <div className="shrink-0 overflow-x-auto border-b px-4 sm:px-5">{tabs}</div>}
        <div className="min-h-0 flex-1 overflow-auto px-4 py-4 sm:px-5">{children}</div>
        {footer && <div className="shrink-0 border-t px-4 py-3 sm:px-5">{footer}</div>}
      </DialogContent>
    </Dialog>
  );
}
