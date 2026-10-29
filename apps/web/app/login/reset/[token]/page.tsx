import { asSystem, authRepo } from '@marsa/db';
import { Button } from '@marsa/ui';
import type { Metadata } from 'next';
import { clock, db } from '@/lib/server';
import { AuthFrame, AuthNotice } from '../../../_components/auth-frame';
import { SetPasswordForm } from '../../password-forms';

export const metadata: Metadata = { title: 'Choose a new password', referrer: 'no-referrer' };
export const dynamic = 'force-dynamic';

export default async function ResetPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const inspected = await authRepo.inspectUserToken(asSystem(db()), 'password_reset', token, clock.now());
  if (!inspected.ok) {
    return (
      <AuthFrame
        title="This link no longer works"
        after={
          <a href="/login" className="lnk">
            Back to sign in
          </a>
        }
      >
        <AuthNotice tone="crit">
          {inspected.problem === 'expired'
            ? 'The reset link expired.'
            : 'The reset link was already used or is not valid.'}{' '}
          Ask for a new one.
        </AuthNotice>
        <Button href="/login/forgot" variant="primary" size="lg" block>
          Send a new link
        </Button>
      </AuthFrame>
    );
  }
  return (
    <AuthFrame
      title="Choose a new password"
      sub={`For ${inspected.user.email}. Signing in again is needed on every device.`}
    >
      <SetPasswordForm token={token} mode="reset" />
    </AuthFrame>
  );
}
