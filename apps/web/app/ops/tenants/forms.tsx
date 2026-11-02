'use client';

import { Button, ConfirmButton, cx } from '@marsa/ui';
import { startTransition, useActionState, useEffect, useRef, type ReactNode } from 'react';
import { CopyButton } from '../_components/copy-button';
import type { OpsFormState } from './actions';

type Action = (prev: OpsFormState, formData: FormData) => Promise<OpsFormState>;

/** One operator form: its fields, a submit button, and what the action answered. */
export function OpsForm({
  action,
  hidden,
  submit,
  variant = 'secondary',
  children,
  inline = false,
  confirm,
  size,
  className,
  submitName,
  disabled,
  disabledReason,
}: {
  action: Action;
  hidden: Record<string, string>;
  submit: string;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  children?: ReactNode;
  inline?: boolean;
  /** Asks before submitting, for actions that are hard to take back. */
  confirm?: { title: string; description: string };
  /** Small buttons in a control row (design/screens/Ops "Demo controls"); inline forms are small too. */
  size?: 'sm' | 'md';
  className?: string;
  /** The button's accessible name when its text repeats down a table ("Set Pricing Officer's mode"). */
  submitName?: string;
  disabled?: boolean;
  /** Said beside a disabled button: why it cannot be used yet. */
  disabledReason?: string;
}) {
  const [state, run, pending] = useActionState(action, { error: null });
  const buttonSize = size ?? (inline ? 'sm' : 'md');
  const form = useRef<HTMLFormElement>(null);
  // Submitted by hand, not as <form action>: React resets a form after every action, so a refused form
  // ("Marsa runs companies in AED") lost everything typed. Cleared only once the action succeeded.
  useEffect(() => {
    if (state.done) form.current?.reset();
  }, [state]);
  return (
    <form
      ref={form}
      onSubmit={(event) => {
        event.preventDefault();
        // With the button that submitted it (ConfirmButton passes its name and value).
        const data = new FormData(event.currentTarget, event.nativeEvent.submitter);
        startTransition(() => run(data));
      }}
      className={cx(inline ? 'ops-form inline' : 'ops-form', className)}
    >
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {children}
      <div className="ops-form-row">
        {confirm ? (
          <ConfirmButton
            variant={variant}
            size={buttonSize}
            loading={pending}
            aria-label={submitName}
            disabled={disabled}
            disabledReason={disabledReason}
            {...confirm}
          >
            {submit}
          </ConfirmButton>
        ) : (
          <Button
            type="submit"
            variant={variant}
            size={buttonSize}
            loading={pending}
            aria-label={submitName}
            disabled={disabled}
            disabledReason={disabledReason}
          >
            {submit}
          </Button>
        )}
        {state.error ? (
          <span className="err" role="alert">
            {state.error}
          </span>
        ) : state.done ? (
          <span className="meta" role="status">
            {state.done}
          </span>
        ) : null}
      </div>
      {state.link ? (
        <div className="ops-form-row">
          <code className="mono ops-link" data-testid="invite-link">
            {state.link}
          </code>
          <CopyButton text={state.link} label="Copy the link" />
        </div>
      ) : null}
    </form>
  );
}
