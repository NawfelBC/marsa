'use client';

import { Button } from '@marsa/ui';
import { useActionState } from 'react';
import { approveAction, type DecisionState } from '../actions';

/** "Approve & send" straight from a list (02 §2.4): the same server checks as the detail screen. */
export function QuickApprove({ id, label, next }: { id: string; label: string; next: string }) {
  const [state, approve, pending] = useActionState<DecisionState, FormData>(approveAction, { error: null });
  return (
    <form action={approve} style={{ display: 'contents' }}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="next" value={next} />
      <Button type="submit" variant="primary" loading={pending} title={state.error ?? undefined}>
        {label}
      </Button>
      {state.error ? (
        <span className="m-field-error" role="alert">
          {state.error}
        </span>
      ) : null}
    </form>
  );
}
