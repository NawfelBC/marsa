import 'server-only';
import {
  asSystem,
  authRepo,
  forTenant,
  hashPassword,
  verifyPassword,
  writeAudit,
  writeSystemAudit,
} from '@marsa/db';
import NextAuth, { CredentialsSignin, type NextAuthConfig } from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import MicrosoftEntraID from 'next-auth/providers/microsoft-entra-id';
import { z } from 'zod';
import { authConfig } from './auth.config';
import { lockState, LOCK_WINDOW_MS } from './lib/auth-policy';
import { allow, spent } from './lib/rate-limit';
import { requestIp } from './lib/request-context';
import { clock, db, env, logger } from './lib/server';
import { rememberThemeAtSignIn } from './lib/theme';
import { currentTraceId, hashIdentifier } from '@marsa/observability';

// Authentication (02 §2.1, D23): email + password (argon2id) and optional Microsoft Entra ID, JWT
// sessions. The JWT carries only the user id, session version and timestamps; every request re-reads the
// user from the database (lib/session.ts), so deactivation and role changes apply at once.

class InvalidCredentials extends CredentialsSignin {
  override code = 'invalid';
}
class LockedAccount extends CredentialsSignin {
  override code = 'locked';
}

const CredentialsInput = z.object({
  email: z.string().trim().min(3).max(320),
  password: z.string().min(1).max(200),
});

// Verifying against a real hash when the email is unknown keeps the response time the same, so timing
// does not reveal which emails have accounts.
let dummyHash: Promise<string> | undefined;
function timingEqualiserHash(): Promise<string> {
  dummyHash ??= hashPassword(`timing-equaliser-${Math.random()}`);
  return dummyHash;
}

async function auditLogin(user: authRepo.AuthUser, ip: string | null, method: 'password' | 'microsoft') {
  const traceId = currentTraceId();
  const summary = `${user.name} signed in`;
  if (user.tenantId) {
    await writeAudit(
      forTenant(db(), {
        tenantId: user.tenantId,
        traceId,
        ip,
        actor: { type: 'user', userId: user.id, role: user.role },
      }),
      {
        action: 'auth.login_succeeded',
        summary,
        subjectType: 'user',
        subjectId: user.id,
        details: { method },
      },
    );
  } else {
    await writeSystemAudit(asSystem(db(), traceId), {
      tenantId: null,
      actorType: 'operator',
      actorUserId: user.id,
      action: 'auth.login_succeeded',
      summary,
      subjectType: 'user',
      subjectId: user.id,
      details: { method },
      ip,
    });
  }
}

async function auditFailure(
  email: string,
  user: authRepo.AuthUser | null,
  reason: string,
  ip: string | null,
) {
  await writeSystemAudit(asSystem(db(), currentTraceId()), {
    tenantId: user?.tenantId ?? null,
    actorType: 'system',
    actorUserId: null,
    action: 'auth.login_failed',
    summary: user ? `Failed sign-in for ${user.name}` : 'Failed sign-in for an unknown email',
    subjectType: user ? 'user' : null,
    subjectId: user?.id ?? null,
    details: { reason, email: hashIdentifier(email) },
    ip,
  });
}

function providers(): NextAuthConfig['providers'] {
  const e = env();
  const list: NextAuthConfig['providers'] = [
    Credentials({
      credentials: { email: {}, password: {} },
      async authorize(raw) {
        const parsed = CredentialsInput.safeParse(raw);
        if (!parsed.success) throw new InvalidCredentials();
        const { email, password } = parsed.data;
        const ip = await requestIp();
        const system = asSystem(db(), currentTraceId());
        const now = clock.now();
        const windowStart = new Date(now.getTime() - LOCK_WINDOW_MS);
        // The lock counts failures per email *and IP* (B123): checked before the password, so a stranger
        // could otherwise keep anyone locked out just by knowing their email. Failures from one IP across
        // all emails have their own limit (`loginFailures`). Both refusals read the same as any lock.
        const ipLimited = ip !== null && spent('loginFailures', ip);
        // Count, verify and record under one per-email lock, so parallel attempts cannot all slip under
        // the limit. Audits are written after the lock is released.
        const outcome = await authRepo.withLoginLock(system, email, async (locked) => {
          const fromIp = { ip };
          const isLocked =
            ipLimited ||
            lockState(
              await authRepo.countFailedLogins(locked, email, windowStart, fromIp),
              await authRepo.oldestFailedLoginSince(locked, email, windowStart, fromIp),
            ).locked;
          const user = await authRepo.findUserByEmail(locked, email);
          if (isLocked) return { user, failure: 'locked' as const };
          const ok = await verifyPassword(user?.passwordHash ?? (await timingEqualiserHash()), password);
          if (!user || !ok || !user.isActive) {
            await authRepo.recordLoginAttempt(locked, { email, ip, succeeded: false });
            if (ip !== null) allow('loginFailures', ip);
            const failure = !user ? 'unknown_email' : !user.isActive ? 'inactive' : 'wrong_password';
            return { user, failure } as const;
          }
          await authRepo.recordLoginAttempt(locked, { email, ip, succeeded: true });
          await authRepo.markLoggedIn(locked, user.id, now);
          return { user, failure: null };
        });
        if (outcome.failure) {
          await auditFailure(email, outcome.user, outcome.failure, ip);
          throw outcome.failure === 'locked' ? new LockedAccount() : new InvalidCredentials();
        }
        const user = outcome.user!;
        await auditLogin(user, ip, 'password');
        return { id: user.id, email: user.email, name: user.name, sessionVersion: user.sessionVersion };
      },
    }),
  ];
  if (entraConfigured()) {
    list.push(
      MicrosoftEntraID({
        clientId: e.MS_CLIENT_ID,
        clientSecret: e.MS_CLIENT_SECRET,
        issuer: `https://login.microsoftonline.com/${e.MS_TENANT}/v2.0`,
      }),
    );
  }
  return list;
}

/** Only tokens issued by the configured directory (MS_TENANT is a directory id, never "common"). */
function entraTenantAllowed(tid: string): boolean {
  return Boolean(tid) && tid.toLowerCase() === (env().MS_TENANT ?? '').toLowerCase();
}

/** Microsoft sign-in is offered only when the app registration is configured. */
export function entraConfigured(): boolean {
  const e = env();
  return Boolean(e.MS_CLIENT_ID && e.MS_CLIENT_SECRET && e.MS_TENANT);
}

export const { handlers, auth, signIn, signOut } = NextAuth(() => ({
  ...authConfig,
  secret: env().AUTH_SECRET,
  providers: providers(),
  logger: {
    // Auth.js wraps the real failure (a database error in authorize) in `cause.err`; log it too.
    error: (error) => {
      const cause = (error as { cause?: { err?: unknown } }).cause?.err;
      logger().warn({ event: 'auth.error', err: error, ...(cause instanceof Error ? { cause } : {}) });
    },
    warn: (code) => logger().warn({ event: 'auth.warning', code }),
    debug: () => undefined,
  },
  callbacks: {
    ...authConfig.callbacks,
    // Entra users must already exist in a tenant (no self sign-up). The account is found by the verified
    // email claim of a token issued by an allowed directory, and bound to the Entra object id on first
    // use; later sign-ins must present the same oid, so a directory account that merely claims a user's
    // email cannot take it over.
    async signIn({ user, account, profile }) {
      if (account?.provider !== 'microsoft-entra-id') return true;
      const claims = (profile ?? {}) as { email?: unknown; oid?: unknown; tid?: unknown };
      const email = typeof claims.email === 'string' ? claims.email : '';
      const oid = typeof claims.oid === 'string' ? claims.oid : '';
      const tid = typeof claims.tid === 'string' ? claims.tid : '';
      const ip = await requestIp();
      const system = asSystem(db(), currentTraceId());
      if (!email || !oid || !entraTenantAllowed(tid)) {
        await auditFailure(email || 'unknown', null, 'entra_claims_refused', ip);
        return '/login?error=not_setup';
      }
      const dbUser = await authRepo.findUserByEmail(system, email);
      if (!dbUser || !dbUser.isActive) {
        await auditFailure(email, dbUser, 'entra_not_set_up', ip);
        return '/login?error=not_setup';
      }
      if ((await authRepo.linkEntraAccount(system, dbUser.id, oid)) === 'mismatch') {
        await auditFailure(email, dbUser, 'entra_oid_mismatch', ip);
        return '/login?error=not_setup';
      }
      await authRepo.markLoggedIn(system, dbUser.id, clock.now());
      await auditLogin(dbUser, ip, 'microsoft');
      await rememberThemeAtSignIn(dbUser.theme);
      user.id = dbUser.id;
      user.sessionVersion = dbUser.sessionVersion;
      return true;
    },
  },
}));
