'use client';

import { Button } from '@marsa/ui';
import { useActionState, type ReactNode } from 'react';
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
}: {
  action: Action;
  hidden: Record<string, string>;
  submit: string;
  variant?: 'primary' | 'secondary' | 'ghost';
  children?: ReactNode;
  inline?: boolean;
}) {
  const [state, run, pending] = useActionState(action, { error: null });
  return (
    <form action={run} className={inline ? 'm-cluster' : 'm-stack'} style={{ gap: inline ? 8 : 12 }}>
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {children}
      <div className="m-cluster" style={{ gap: 10 }}>
        <Button type="submit" variant={variant} size={inline ? 'sm' : 'md'} loading={pending}>
          {submit}
        </Button>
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
    </form>
  );
}
