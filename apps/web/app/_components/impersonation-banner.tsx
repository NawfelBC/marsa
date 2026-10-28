'use client';

import { Button } from '@marsa/ui/legacy';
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
    <div
      role="region"
      aria-label="Operator view"
      // The fixed height is what the pinned top bars offset by (--m-sticky-top in marsa-app.css).
      className="m-opbar"
      style={{
        position: 'sticky',
        top: 0,
        zIndex: 40,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
        height: 48,
        boxSizing: 'border-box',
        padding: '0 16px',
        background: 'var(--accent)',
        color: 'var(--on-accent)',
        fontSize: 13.5,
        fontWeight: 700,
      }}
    >
      <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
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
