import type { ReactNode } from 'react';
import { requireAppUser } from '@/lib/session';
import { ImpersonationBanner } from '../_components/impersonation-banner';
import { LinkInterceptor } from '../_components/link-interceptor';

// Authenticated client app. Each screen draws its own frame through AppScreen (desktop top bar and
// phone shell, B4); the layout checks the session and shows the operator banner on every page.
export const dynamic = 'force-dynamic';

export default async function ClientAppLayout({ children }: { children: ReactNode }) {
  const { user } = await requireAppUser('/app');
  return (
    <>
      {user.operator ? <ImpersonationBanner userName={user.name} tenantName={user.tenantName} /> : null}
      <LinkInterceptor />
      {children}
    </>
  );
}
