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
import { clock, db, env, logger } from './lib/server';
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

function clientIp(request: Request | undefined): string | null {
  const forwarded = request?.headers.get('x-forwarded-for');
  return forwarded ? forwarded.split(',')[0]!.trim() : null;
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
      async authorize(raw, request) {
        const parsed = CredentialsInput.safeParse(raw);
        if (!parsed.success) throw new InvalidCredentials();
        const { email, password } = parsed.data;
        const ip = clientIp(request);
        const system = asSystem(db(), currentTraceId());
        const now = clock.now();
        const windowStart = new Date(now.getTime() - LOCK_WINDOW_MS);
        const failures = await authRepo.countFailedLogins(system, email, windowStart);
        const lock = lockState(failures, await authRepo.oldestFailedLoginSince(system, email, windowStart));
        const user = await authRepo.findUserByEmail(system, email);
        if (lock.locked) {
          await auditFailure(email, user, 'locked', ip);
          throw new LockedAccount();
        }
        const ok = await verifyPassword(user?.passwordHash ?? (await timingEqualiserHash()), password);
        if (!user || !ok || !user.isActive) {
          await authRepo.recordLoginAttempt(system, { email, ip, succeeded: false });
          await auditFailure(
            email,
            user,
            !user ? 'unknown_email' : !user.isActive ? 'inactive' : 'wrong_password',
            ip,
          );
          throw new InvalidCredentials();
        }
        await authRepo.recordLoginAttempt(system, { email, ip, succeeded: true });
        await authRepo.markLoggedIn(system, user.id, now);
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
    error: (error) => logger().warn({ event: 'auth.error', err: error }),
    warn: (code) => logger().warn({ event: 'auth.warning', code }),
    debug: () => undefined,
  },
  callbacks: {
    ...authConfig.callbacks,
    // Entra users must already exist in a tenant (no self sign-up); emails match case-insensitively.
    async signIn({ user, account, profile }) {
      if (account?.provider !== 'microsoft-entra-id') return true;
      const email = String(
        profile?.email ?? (profile as { preferred_username?: string } | undefined)?.preferred_username ?? '',
      );
      const system = asSystem(db(), currentTraceId());
      const dbUser = email ? await authRepo.findUserByEmail(system, email) : null;
      if (!dbUser || !dbUser.isActive) {
        await auditFailure(email, dbUser, 'entra_not_set_up', null);
        return '/login?error=not_setup';
      }
      if (profile?.oid) await authRepo.linkEntraAccount(system, dbUser.id, String(profile.oid));
      await authRepo.markLoggedIn(system, dbUser.id, clock.now());
      await auditLogin(dbUser, null, 'microsoft');
      user.id = dbUser.id;
      user.sessionVersion = dbUser.sessionVersion;
      return true;
    },
  },
}));
