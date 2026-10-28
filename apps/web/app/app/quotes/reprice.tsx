'use client';

import { Button, Chip } from '@marsa/ui/legacy';
import { useActionState } from 'react';
import { repriceAction, type OutcomeState } from './actions';

const initial: OutcomeState = { error: null };

/** "Re-price with today's rates" on a quote that expired before it was sent (02 §2.5.3). */
export function RepriceButton({ quoteId, actingAs }: { quoteId: string; actingAs: string | null }) {
  const [state, action, pending] = useActionState(repriceAction, initial);
  return (
    <form action={action} className="m-stack" style={{ gap: 8 }}>
      <input type="hidden" name="quoteId" value={quoteId} />
      {actingAs ? (
        <label className="m-cluster" style={{ gap: 8, fontSize: 13 }}>
          <input type="checkbox" name="operatorConfirmed" value="true" required />I am deciding as {actingAs}
        </label>
      ) : null}
      <Button type="submit" variant="primary" loading={pending} disabled={state.done !== undefined}>
        Re-price with today’s rates
      </Button>
      {state.done ? (
        <Chip tone="ok" role="status">
          {state.done}
        </Chip>
      ) : null}
      {state.error ? (
        <span className="m-field-error" role="alert">
          {state.error}
        </span>
      ) : null}
    </form>
  );
}
