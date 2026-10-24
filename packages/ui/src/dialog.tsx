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

/**
 * Modal dialog on the native <dialog> element: focus is trapped, Escape closes, the page behind is inert.
 * Styled as a surface card on a rgba(0,0,0,.6) backdrop.
 */
export function Dialog({ open, onClose, title, description, children, actions }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const base = useId().replace(/:/g, '');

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
