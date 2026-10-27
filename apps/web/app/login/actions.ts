'use server';

import { asSystem, authRepo, forTenant, writeAudit, writeSystemAudit } from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import { AuthError, CredentialsSignin } from 'next-auth';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { signIn, signOut } from '@/auth';
import { safeNextPath } from '@/lib/auth-policy';
import { endImpersonation } from '@/lib/impersonation';
import { requestIp, tracedAction } from '@/lib/request-context';
import { db, env } from '@/lib/server';
import { getSignedInUser } from '@/lib/session';

export interface LoginState {
  error: string | null;
  email: string;
}

const LoginInput = z.object({
  email: z.string().trim().email('Enter a valid email address.'),
  password: z.string().min(1, 'Enter your password.'),
  next: z.string().optional(),
});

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
    const isOperator =
      (await authRepo.findUserByEmail(asSystem(db()), parsed.data.email))?.role === 'operator';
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
    // Our own relative redirect, not Auth.js's: it makes the path absolute, and behind the Azure proxy
    // Next.js then treats it as external and leaves the sign-in page on screen under the new URL.
    redirect(redirectTo);
  },
);

export const microsoftLoginAction = tracedAction(async (formData: FormData) => {
  await signIn('microsoft-entra-id', { redirectTo: safeNextPath(String(formData.get('next') ?? '')) });
});

/** Demo environments only: one click signs in as Faisal (09-demo §1.2). The password comes from env. */
export const demoLoginAction = tracedAction(async () => {
  const e = env();
  if (e.APP_ENV !== 'demo' || !e.DEMO_PASSWORD)
    throw new Error('Demo sign-in is only available in the demo environment');
  await signIn('credentials', {
    email: 'faisal@kanzaracargo.ae',
    password: e.DEMO_PASSWORD,
    redirect: false,
  });
  redirect('/app');
});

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
  redirect('/login'); // relative, for the same reason as in loginAction
});
