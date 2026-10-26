import { Button, Divider } from '@marsa/ui';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { entraConfigured } from '@/auth';
import { safeNextPath } from '@/lib/auth-policy';
import { env } from '@/lib/server';
import { getSignedInUser } from '@/lib/session';
import { AuthCard, AuthNotice } from '../_components/auth-card';
import { demoLoginAction, microsoftLoginAction } from './actions';
import { LoginForm } from './login-form';

export const metadata: Metadata = { title: 'Sign in' };
export const dynamic = 'force-dynamic';

const NOTICES: Record<string, { tone: 'ok' | 'crit' | 'info'; text: string }> = {
  reset: { tone: 'ok', text: 'Your password is set. Sign in with it now.' },
  invited: { tone: 'ok', text: 'Your account is ready. Sign in to continue.' },
  not_setup: { tone: 'crit', text: "This account isn't set up for Marsa. Ask your administrator." },
  signed_out: { tone: 'info', text: 'Your session ended. Sign in again.' },
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  // The Outlook add-in's sign-in dialog (D24) comes back to the page that hands the pane its token.
  const next =
    params.addin === '1'
      ? '/addin/outlook/sign-in'
      : safeNextPath(typeof params.next === 'string' ? params.next : null);
  const user = await getSignedInUser();
  if (user) redirect(user.role === 'operator' ? '/ops' : next);

  const notice =
    typeof params.error === 'string'
      ? (NOTICES[params.error] ?? { tone: 'crit' as const, text: 'Sign-in failed. Try again.' })
      : typeof params.notice === 'string'
        ? NOTICES[params.notice]
        : undefined;
  const isDemo = env().APP_ENV === 'demo';
  const microsoft = entraConfigured();

  return (
    <AuthCard title="Sign in" footer={<a href="/login/forgot">Forgot your password?</a>}>
      {notice ? <AuthNotice tone={notice.tone}>{notice.text}</AuthNotice> : null}
      <LoginForm next={next} />
      {microsoft || isDemo ? (
        <>
          <Divider />
          {microsoft ? (
            <form action={microsoftLoginAction}>
              <input type="hidden" name="next" value={next} />
              <Button type="submit" variant="secondary" size="lg" block>
                Sign in with Microsoft
              </Button>
            </form>
          ) : null}
          {isDemo ? (
            <form action={demoLoginAction}>
              <Button type="submit" variant="secondary" size="lg" block>
                Sign in as Faisal (demo)
              </Button>
            </form>
          ) : null}
        </>
      ) : null}
    </AuthCard>
  );
}
