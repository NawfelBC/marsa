'use client';

import { Button } from '@marsa/ui';
import { useActionState } from 'react';
import { backToGrowthAction, showFullPackageAction, type DemoState } from './actions';

const initial: DemoState = { error: null };

/** "Show Full package" / "Back to Growth" (09 §3.6). */
export function PackageSwitch({ tenantId, full }: { tenantId: string; full: boolean }) {
  const [state, action, pending] = useActionState(full ? backToGrowthAction : showFullPackageAction, initial);
  return (
    <form action={action} className="m-cluster" style={{ gap: 10 }}>
      <input type="hidden" name="tenantId" value={tenantId} />
      <Button type="submit" variant={full ? 'secondary' : 'primary'} loading={pending}>
        {full ? 'Back to Growth' : 'Show Full package'}
      </Button>
      {state.error ? (
        <span className="m-field-error" role="alert">
          {state.error}
        </span>
      ) : state.done ? (
        <span className="m-meta" role="status">
          {state.done}
        </span>
      ) : pending && !full ? (
        <span className="m-meta" role="status">
          Hiring the Full crew and pricing the tender…
        </span>
      ) : null}
    </form>
  );
}
