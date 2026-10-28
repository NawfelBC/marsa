'use client';

import { Button, ConfirmButton } from '@marsa/ui/legacy';
import { useActionState, type ReactNode } from 'react';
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
}: {
  action: Action;
  hidden: Record<string, string>;
  submit: string;
  variant?: 'primary' | 'secondary' | 'ghost';
  children?: ReactNode;
  inline?: boolean;
  /** Asks before submitting, for actions that are hard to take back. */
  confirm?: { title: string; description: string };
}) {
  const [state, run, pending] = useActionState(action, { error: null });
  return (
    <form
      action={run}
      className={inline ? 'm-cluster ops-inline' : 'm-stack'}
      style={{ gap: inline ? 8 : 12 }}
    >
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {children}
      <div className="m-cluster" style={{ gap: 10 }}>
        {confirm ? (
          <ConfirmButton variant={variant} size={inline ? 'sm' : 'md'} loading={pending} {...confirm}>
            {submit}
          </ConfirmButton>
        ) : (
          <Button type="submit" variant={variant} size={inline ? 'sm' : 'md'} loading={pending}>
            {submit}
          </Button>
        )}
        {state.error ? (
          <span className="m-field-error" role="alert">
            {state.error}
          </span>
        ) : state.done ? (
          <span className="m-meta" role="status">
            {state.done}
          </span>
        ) : null}
      </div>
      {state.link ? (
        <div className="m-cluster" style={{ gap: 8 }}>
          <code className="m-mono" style={{ wordBreak: 'break-all', fontSize: 12 }} data-testid="invite-link">
            {state.link}
          </code>
          <CopyButton text={state.link} label="Copy the link" />
        </div>
      ) : null}
    </form>
  );
}
