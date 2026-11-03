import { DEMO_AI_LIMIT_REACHED } from '@marsa/core/copy';
import type { ReactNode } from 'react';
import { demoAiLimitReached } from '@/lib/ai';
import { requireAppUser } from '@/lib/session';
import { ImpersonationBanner } from '../_components/impersonation-banner';
import { InlineValidity } from '../_components/inline-validity';
import { LinkInterceptor } from '../_components/link-interceptor';
import { NavProgress } from '../_components/nav-progress';

// Authenticated client app. Each screen draws its own frame through AppScreen (desktop top bar and
// phone shell, B4); the layout checks the session and shows the operator banner and the demo AI limit
// (B94) on every page.
export const dynamic = 'force-dynamic';

const DEMO_LIMIT_STYLE = {
  padding: '8px 16px',
  textAlign: 'center',
  fontSize: 13.5,
  fontWeight: 600,
  background: 'var(--warn-tint)',
  color: 'var(--warn)',
  borderBottom: '1px solid var(--line)',
} as const;

export default async function ClientAppLayout({ children }: { children: ReactNode }) {
  const { user, scope } = await requireAppUser('/app');
  const demoLimit = await demoAiLimitReached(scope);
  return (
    <>
      {user.operator ? <ImpersonationBanner userName={user.name} tenantName={user.tenantName} /> : null}
      {demoLimit ? (
        <div role="status" style={DEMO_LIMIT_STYLE}>
          {DEMO_AI_LIMIT_REACHED}
        </div>
      ) : null}
      <LinkInterceptor />
      <NavProgress />
      <InlineValidity />
      {children}
    </>
  );
}
