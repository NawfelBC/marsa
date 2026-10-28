'use server';

import { asSystem, authRepo, forTenant, writeAudit, writeSystemAudit } from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import { AuthError, CredentialsSignin } from 'next-auth';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { signIn, signOut } from '@/auth';
import { safeNextPath } from '@/lib/auth-policy';
import { demoKeyMatches } from '@/lib/demo-login-core';
import { endImpersonation } from '@/lib/impersonation';
import { allow } from '@/lib/rate-limit';
import { requestIp, tracedAction } from '@/lib/request-context';
import { db, env, logger } from '@/lib/server';
import { getSignedInUser } from '@/lib/session';
import { THEME_COOKIE, THEME_COOKIE_MAX_AGE } from '@/lib/theme-core';

export interface LoginState {
  error: string | null;
  email: string;
  /** Set on success: the form navigates there with a full page load (see signedInTo). */
  redirectTo?: string;
}

/**
 * Where the browser goes after signing in. The form loads it as a new page instead of the action
 * redirecting: a redirect makes Next.js fetch the target from itself on the server, and on Azure that
 * fetch came back as the sign-in page, which stayed on screen under the new URL until a refresh.
 */
function signedInTo(path: string): { redirectTo: string } {
  return { redirectTo: path };
}

const LoginInput = z.object({
  email: z.string().trim().email('Enter a valid email address.'),
  password: z.string().min(1, 'Enter your password.'),
  next: z.string().optional(),
});

/** The seeded demo user the private link signs in as (09-demo §1.2). */
const DEMO_EMAIL = 'faisal@kanzaracargo.ae';

const MESSAGES: Record<string, string> = {
  invalid: "That email and password don't match. Check them and try again.",
  locked: 'Too many attempts with this email. Wait 15 minutes, then try again.',
};

export const loginAction = tracedAction(
  async (_previous: LoginState, formData: FormData): Promise<LoginState> => {
    const parsed = LoginInput.safeParse({
      email: formData.get('email'),
      password: formData.get('password'),
      next: formData.get('next') ?? undefined,
    });
    const email = String(formData.get('email') ?? '');
    if (!parsed.success)
      return { error: parsed.error.issues[0]?.message ?? 'Enter your email and password.', email };
    // Operators work in the console: they land there directly (a client page would only send them on).
    const next = safeNextPath(parsed.data.next);
    const account = await authRepo.findUserByEmail(asSystem(db()), parsed.data.email);
    const isOperator = account?.role === 'operator';
    const redirectTo = isOperator && !next.startsWith('/ops') ? '/ops' : next;
    try {
      await signIn('credentials', {
        email: parsed.data.email,
        password: parsed.data.password,
        redirect: false,
      });
    } catch (err) {
      if (err instanceof CredentialsSignin) return { error: MESSAGES[err.code] ?? MESSAGES.invalid!, email };
      if (err instanceof AuthError) return { error: 'Sign-in failed. Try again in a moment.', email };
      throw err;
    }
    // The person's saved light/dark choice follows them to this device (design/IMPLEMENTATION.md §6).
    if (account?.theme)
      (await cookies()).set(THEME_COOKIE, account.theme, {
        path: '/',
        maxAge: THEME_COOKIE_MAX_AGE,
        sameSite: 'lax',
      });
    return { error: null, email, ...signedInTo(redirectTo) };
  },
);

export const microsoftLoginAction = tracedAction(async (formData: FormData) => {
  await signIn('microsoft-entra-id', { redirectTo: safeNextPath(String(formData.get('next') ?? '')) });
});

/**
 * The private demo link (09-demo §1.2, B94): one click signs in as Faisal, but only with DEMO_LOGIN_KEY,
 * checked here again (the button is not the guard), at most 10 tries per IP an hour. Never in production.
 */
export const demoLoginAction = tracedAction(
  async (_previous: { redirectTo?: string }, formData: FormData) => {
    const e = env();
    const ip = await requestIp();
    const config = { appEnv: e.APP_ENV, key: e.DEMO_LOGIN_KEY, password: e.DEMO_PASSWORD };
    if (!allow('demoLogin', ip ?? 'unknown')) {
      logger().warn({ event: 'auth.demo_login_limited', ip }, 'Demo sign-in rate limit reached');
      redirect('/login?error=demo_limited');
    }
    if (!demoKeyMatches(config, formData.get('key'))) {
      logger().warn({ event: 'auth.demo_login_refused', ip }, 'Demo sign-in refused: missing or wrong key');
      redirect('/login?error=demo_refused');
    }
    await signIn('credentials', { email: DEMO_EMAIL, password: e.DEMO_PASSWORD, redirect: false });
    const user = await authRepo.findUserByEmail(asSystem(db()), DEMO_EMAIL);
    if (user?.tenantId) {
      await writeAudit(
        forTenant(db(), {
          tenantId: user.tenantId,
          traceId: currentTraceId(),
          ip,
          actor: { type: 'user', userId: user.id, role: user.role },
        }),
        {
          action: 'auth.demo_login',
          summary: `${user.name} signed in through the private demo link`,
          subjectType: 'user',
          subjectId: user.id,
        },
      );
    }
    return signedInTo('/app');
  },
);

export const signOutAction = tracedAction(async () => {
  const user = await getSignedInUser();
  if (user) {
    const traceId = currentTraceId();
    const ip = await requestIp();
    if (user.tenantId) {
      await writeAudit(
        forTenant(db(), {
          tenantId: user.tenantId,
          traceId,
          ip,
          actor: { type: 'user', userId: user.id, role: user.role },
        }),
        {
          action: 'auth.logout',
          summary: `${user.name} signed out`,
          subjectType: 'user',
          subjectId: user.id,
        },
      );
    } else {
      await writeSystemAudit(asSystem(db(), traceId), {
        tenantId: null,
        actorType: 'operator',
        actorUserId: user.id,
        action: 'auth.logout',
        summary: `${user.name} signed out`,
        ip,
      });
      await endImpersonation(user, 'signed_out');
    }
  }
  await signOut({ redirect: false });
  // Relative: Auth.js's absolute URL is treated as external. The sign-in page needs no session, so
  // Next.js's server-side fetch of it (see signedInTo) is fine here.
  redirect('/login');
});
