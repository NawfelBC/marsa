'use client';

import { Button } from '@marsa/ui';
import { useActionState } from 'react';
import { usePageLoad } from '../../_components/use-page-load';
import { startImpersonationAction, type PageLoadState } from '../actions';

/** "View as" on a tenant's user row: starts the audited impersonation, then loads /app as a new page. */
export function ViewAsButton({
  userId,
  firstName,
  label,
  variant = 'secondary',
  size = 'sm',
}: {
  userId: string;
  firstName?: string;
  /** In place of "View as {firstName}" (the Overview's "Impersonate"). */
  label?: string;
  variant?: 'primary' | 'secondary' | 'ghost';
  size?: 'sm' | 'md';
}) {
  const [state, action, pending] = useActionState<PageLoadState, FormData>(startImpersonationAction, {});
  const leaving = usePageLoad(state.redirectTo);
  return (
    <form action={action}>
      <input type="hidden" name="userId" value={userId} />
      <Button type="submit" variant={variant} size={size} loading={pending || leaving}>
        {label ?? `View as ${firstName}`}
      </Button>
    </form>
  );
}
