'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';

function useModal(open: boolean) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      if (typeof el.showModal === 'function') el.showModal();
      else el.setAttribute('open', '');
    } else if (!open && el.open) {
      if (typeof el.close === 'function') el.close();
      else el.removeAttribute('open');
    }
  }, [open]);
  return ref;
}

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** Buttons, right-aligned at the bottom. */
  actions?: ReactNode;
}

/** A modal on the native <dialog>: focus is trapped, Escape closes, the page behind is inert. */
export function Dialog({ open, onClose, title, description, children, actions }: DialogProps) {
  const ref = useModal(open);
  const base = useId().replace(/:/g, '');
  return (
    <dialog
      ref={ref}
      className="dlg"
      aria-labelledby={`${base}-title`}
      aria-describedby={description ? `${base}-desc` : undefined}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        // A click on the backdrop targets the <dialog> element itself.
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {open ? (
        <div className="dlg-body">
          <h2 className="h2" id={`${base}-title`}>
            {title}
          </h2>
          {description ? (
            <p className="dlg-desc" id={`${base}-desc`}>
              {description}
            </p>
          ) : null}
          {children}
          {actions ? <div className="dlg-actions">{actions}</div> : null}
        </div>
      ) : null}
    </dialog>
  );
}

export interface PaletteDialogProps {
  open: boolean;
  onClose: () => void;
  /** The accessible name; a palette has no visible heading. */
  label: string;
  children?: ReactNode;
}

/**
 * The command palette's frame (design/screens/SearchPalette): 640 px, 96 px from the top, field and
 * list edge to edge. Children mount only while open, so each opening starts fresh.
 */
export function PaletteDialog({ open, onClose, label, children }: PaletteDialogProps) {
  const ref = useModal(open);
  return (
    <dialog
      ref={ref}
      className="dlg pal"
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {open ? children : null}
    </dialog>
  );
}
