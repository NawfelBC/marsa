'use client';

import { Button } from '@marsa/ui';
import { useActionState } from 'react';
import { stopImpersonationAction, type PageLoadState } from '../ops/actions';
import { usePageLoad } from './use-page-load';

/** Persistent banner while an operator views the app as a client user (02 §2.1, 07 §4.8). */
export function ImpersonationBanner({
  userName,
  tenantName,
}: {
  userName: string;
  tenantName: string | null;
}) {
  // Ending clears the impersonation cookie, so the console loads as a new page (use-page-load.ts).
  const [state, action, pending] = useActionState<PageLoadState, FormData>(stopImpersonationAction, {});
  const leaving = usePageLoad(state.redirectTo);
  return (
    <div role="region" aria-label="Operator view" className="opbar">
      <span className="opbar-text">
        Viewing as {userName}
        {tenantName ? ` · ${tenantName}` : ''}
      </span>
      <form action={action}>
        <Button type="submit" variant="secondary" size="sm" loading={pending || leaving}>
          End
        </Button>
      </form>
    </div>
  );
}
