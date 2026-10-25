import { asSystem, authRepo } from '@marsa/db';
import type { Metadata } from 'next';
import { clock, db } from '@/lib/server';
import { AuthCard, AuthNotice } from '../../_components/auth-card';
import { SetPasswordForm } from '../../login/password-forms';

export const metadata: Metadata = { title: 'Join Marsa', referrer: 'no-referrer' };
export const dynamic = 'force-dynamic';

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const inspected = await authRepo.inspectUserToken(asSystem(db()), 'invite', token, clock.now());
  if (!inspected.ok) {
    return (
      <AuthCard title="This invite no longer works" footer={<a href="/login">Go to sign in</a>}>
        <AuthNotice tone="crit">
          {inspected.problem === 'expired'
            ? 'The invite expired after 7 days. Ask the person who invited you to send a new one.'
            : 'The invite was already used or is not valid. If you already set your password, sign in.'}
        </AuthNotice>
      </AuthCard>
    );
  }
  const { user } = inspected;
  return (
    <AuthCard
      title={`Join ${user.tenantName ?? 'Marsa'}`}
      sub={`Welcome, ${user.name}. Choose a password for ${user.email}.`}
    >
      <SetPasswordForm token={token} mode="invite" />
    </AuthCard>
  );
}
