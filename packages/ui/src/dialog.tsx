'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** Buttons, right-aligned at the bottom. */
  actions?: ReactNode;
}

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

/**
 * Modal dialog on the native <dialog> element: focus is trapped, Escape closes, the page behind is inert.
 * Styled as a surface card on a rgba(0,0,0,.6) backdrop.
 */
export function Dialog({ open, onClose, title, description, children, actions }: DialogProps) {
  const ref = useModal(open);
  const base = useId().replace(/:/g, '');

  return (
    <dialog
      ref={ref}
      className="m-dialog"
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
        <div className="m-dialog-body">
          <h2 className="m-h2" id={`${base}-title`}>
            {title}
          </h2>
          {description ? (
            <p className="m-sub" id={`${base}-desc`}>
              {description}
            </p>
          ) : null}
          {children}
          {actions ? <div className="m-dialog-actions">{actions}</div> : null}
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
 * A command palette's frame: the same modal <dialog> as Dialog, wider, near the top of the screen and
 * without a heading or padding, so the field and the list run edge to edge. Children mount only while
 * open, so each opening starts fresh.
 */
export function PaletteDialog({ open, onClose, label, children }: PaletteDialogProps) {
  const ref = useModal(open);
  return (
    <dialog
      ref={ref}
      className="m-dialog m-palette"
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
