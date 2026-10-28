import { asSystem, authRepo } from '@marsa/db';
import { Button } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { clock, db } from '@/lib/server';
import { AuthCard, AuthNotice } from '../../../_components/auth-card';
import { SetPasswordForm } from '../../password-forms';

export const metadata: Metadata = { title: 'Choose a new password', referrer: 'no-referrer' };
export const dynamic = 'force-dynamic';

export default async function ResetPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const inspected = await authRepo.inspectUserToken(asSystem(db()), 'password_reset', token, clock.now());
  if (!inspected.ok) {
    return (
      <AuthCard title="This link no longer works">
        <AuthNotice tone="crit">
          {inspected.problem === 'expired'
            ? 'The reset link expired.'
            : 'The reset link was already used or is not valid.'}{' '}
          Ask for a new one.
        </AuthNotice>
        <Button href="/login/forgot" variant="primary" size="lg" block>
          Send a new link
        </Button>
      </AuthCard>
    );
  }
  return (
    <AuthCard
      title="Choose a new password"
      sub={`For ${inspected.user.email}. Signing in again is needed on every device.`}
    >
      <SetPasswordForm token={token} mode="reset" />
    </AuthCard>
  );
}
