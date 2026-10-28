'use client';

import { Button } from '@marsa/ui/legacy';
import { useActionState } from 'react';
import { checkMoneyAction, type MoneyCheckState } from './actions';

const initial: MoneyCheckState = { error: null };

/** "Check money now": queues the Cost Controller's look at this shipment; the page shows the result. */
export function CheckMoneyButton({ shipmentRef }: { shipmentRef: string }) {
  const [state, action, pending] = useActionState(checkMoneyAction, initial);
  return (
    <form action={action} className="m-cluster" style={{ gap: 8 }}>
      <input type="hidden" name="ref" value={shipmentRef} />
      <Button type="submit" variant="secondary" size="sm" loading={pending} disabled={state.done === true}>
        {state.done ? 'Checking' : 'Check money now'}
      </Button>
      {state.done ? (
        <span className="m-meta" role="status">
          The Cost Controller is looking. Refresh in a minute.
        </span>
      ) : null}
      {state.error ? (
        <span className="m-field-error" role="alert">
          {state.error}
        </span>
      ) : null}
    </form>
  );
}
