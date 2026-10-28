'use client';

import { Button } from '@marsa/ui/legacy';
import { useActionState } from 'react';
import { usePageLoad } from '../../_components/use-page-load';
import { startImpersonationAction, type PageLoadState } from '../actions';

/** "View as" on a tenant's user row: starts the audited impersonation, then loads /app as a new page. */
export function ViewAsButton({ userId, firstName }: { userId: string; firstName: string }) {
  const [state, action, pending] = useActionState<PageLoadState, FormData>(startImpersonationAction, {});
  const leaving = usePageLoad(state.redirectTo);
  return (
    <form action={action}>
      <input type="hidden" name="userId" value={userId} />
      <Button type="submit" size="sm" loading={pending || leaving}>
        View as {firstName}
      </Button>
    </form>
  );
}
