'use client';

import { Button, StatusDot } from '@marsa/ui';
import { useActionState } from 'react';
import { repriceAction, type OutcomeState } from './actions';

const initial: OutcomeState = { error: null };

/** "Re-price with today's rates" on a quote that expired before it was sent (02 §2.5.3). */
export function RepriceButton({ quoteId, actingAs }: { quoteId: string; actingAs: string | null }) {
  const [state, action, pending] = useActionState(repriceAction, initial);
  return (
    <form action={action} className="stack" style={{ gap: 8 }}>
      <input type="hidden" name="quoteId" value={quoteId} />
      {actingAs ? (
        <label className="check">
          <input type="checkbox" name="operatorConfirmed" value="true" required />I am deciding as {actingAs}
        </label>
      ) : null}
      <div>
        <Button type="submit" variant="primary" loading={pending} disabled={state.done !== undefined}>
          Re-price with today’s rates
        </Button>
      </div>
      {state.done ? (
        <span role="status">
          <StatusDot tone="ok">{state.done}</StatusDot>
        </span>
      ) : null}
      {state.error ? (
        <span className="ap-err" role="alert">
          {state.error}
        </span>
      ) : null}
    </form>
  );
}
