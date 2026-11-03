'use client';

import { useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { useFormStatus } from 'react-dom';
import { Button, type ButtonSize, type ButtonVariant } from './button';
import { Dialog } from './dialog';

export interface ConfirmButtonProps {
  /** The trigger's label. */
  children: ReactNode;
  /** The question ("Delete this rule?"). */
  title: ReactNode;
  /** What happens, and whether it can be undone. */
  description?: ReactNode;
  /** The confirming button's label; defaults to the trigger's. */
  confirmLabel?: ReactNode;
  /** The action destroys or removes something: the dialog's confirm is red (the trigger may stay quiet). */
  destructive?: boolean;
  variant?: ButtonVariant;
  size?: ButtonSize;
  block?: boolean;
  /** Overrides the form's own pending state (for forms run through useActionState). */
  loading?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  /** Sent with the form, as a submit button's name and value would be. */
  name?: string;
  value?: string;
  /** The form it submits when it sits outside it (a page header's Save). */
  form?: string;
  className?: string;
  style?: CSSProperties;
  'aria-label'?: string;
}

/**
 * A submit button that asks first. Render it inside the form it submits: the trigger only opens the
 * dialog (after the browser's own validation passes), and "Confirm" submits the enclosing form. The
 * dialog stays in the form's DOM, so the form's fields and this button's name/value go with it. Focus
 * lands on Cancel, so a stray Enter never confirms.
 */
export function ConfirmButton({
  children,
  title,
  description,
  confirmLabel,
  destructive,
  name,
  value,
  form,
  loading,
  ...trigger
}: ConfirmButtonProps) {
  const [open, setOpen] = useState(false);
  const { pending } = useFormStatus();
  const busy = loading ?? pending;

  const ask = (event: MouseEvent<HTMLButtonElement>) => {
    const owner = event.currentTarget.form;
    if (owner && !owner.reportValidity()) return;
    setOpen(true);
  };

  const confirm = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    // Submit before the dialog unmounts this button, so it is still the submitter.
    const button = event.currentTarget;
    button.form?.requestSubmit(button);
    setOpen(false);
  };

  return (
    <>
      <Button {...trigger} type="button" form={form} loading={busy} onClick={ask}>
        {children}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={title}
        description={description}
        actions={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            {/* A destructive action is red where it happens: the confirm. */}
            <Button
              type="submit"
              variant={destructive || trigger.variant === 'danger' ? 'danger' : 'primary'}
              form={form}
              name={name}
              value={value}
              onClick={confirm}
            >
              {confirmLabel ?? children}
            </Button>
          </>
        }
      />
    </>
  );
}
