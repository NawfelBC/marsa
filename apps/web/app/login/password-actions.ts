'use server';

import {
  asSystem,
  authRepo,
  forTenant,
  hashPassword,
  newToken,
  passwordProblems,
  writeAudit,
  writeSystemAudit,
} from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { appUrl, notify } from '@/lib/notify';
import { clock, db, logger } from '@/lib/server';

const RESET_TTL_MS = 60 * 60 * 1000;

export interface RequestResetState {
  sent: boolean;
  error: string | null;
}

/**
 * Always answers the same way, whether or not the email has an account, so the form cannot be used to
 * discover accounts. The link (1 hour, single use) goes out through internalNotify (D4).
 */
export async function requestPasswordResetAction(
  _previous: RequestResetState,
  formData: FormData,
): Promise<RequestResetState> {
  const parsed = z.string().trim().email().safeParse(formData.get('email'));
  if (!parsed.success) return { sent: false, error: 'Enter a valid email address.' };
  const traceId = currentTraceId();
  const system = asSystem(db(), traceId);
  const user = await authRepo.findUserByEmail(system, parsed.data);
  if (user && user.isActive) {
    const token = newToken();
    await authRepo.createUserToken(system, {
      userId: user.id,
      tenantId: user.tenantId,
      purpose: 'password_reset',
      tokenHash: token.hash,
      expiresAt: new Date(clock.now().getTime() + RESET_TTL_MS),
      createdBy: null,
    });
    try {
      await notify({
        tenantId: user.tenantId,
        recipients: [{ userId: user.id }],
        channels: ['email'],
        kind: 'system',
        title: 'Reset your Marsa password',
        traceId,
        email: {
          subject: 'Reset your Marsa password',
          heading: 'Reset your password',
          paragraphs: [
            `Hi ${user.name.split(' ')[0]}, someone asked to reset the password for your Marsa account.`,
            'The link works once and expires in one hour. If you did not ask for this, ignore this email.',
          ],
          action: { label: 'Choose a new password', url: appUrl(`/login/reset/${token.raw}`) },
        },
      });
    } catch (err) {
      logger().error({ event: 'auth.reset_email_failed', err });
    }
    await writeSystemAudit(system, {
      tenantId: user.tenantId,
      actorType: 'system',
      actorUserId: null,
      action: 'auth.password_reset_requested',
      summary: `Password reset requested for ${user.name}`,
      subjectType: 'user',
      subjectId: user.id,
    });
  }
  return { sent: true, error: null };
}

export interface SetPasswordState {
  error: string | null;
}

const SetPasswordInput = z.object({ token: z.string().min(10), password: z.string(), confirm: z.string() });

async function setPassword(
  purpose: 'password_reset' | 'invite',
  formData: FormData,
): Promise<SetPasswordState> {
  const parsed = SetPasswordInput.safeParse({
    token: formData.get('token'),
    password: formData.get('password'),
    confirm: formData.get('confirm'),
  });
  if (!parsed.success) return { error: 'Enter and confirm your new password.' };
  if (parsed.data.password !== parsed.data.confirm) return { error: "The two passwords don't match." };
  const system = asSystem(db(), currentTraceId());
  const inspected = await authRepo.inspectUserToken(system, purpose, parsed.data.token, clock.now());
  if (!inspected.ok) return { error: 'This link no longer works. Ask for a new one.' };
  const problems = passwordProblems(parsed.data.password, inspected.user.email);
  if (problems.length > 0) return { error: problems.join(' ') };
  const result = await authRepo.consumeTokenAndSetPassword(system, {
    purpose,
    raw: parsed.data.token,
    passwordHash: await hashPassword(parsed.data.password),
    now: clock.now(),
  });
  if (!result.ok) return { error: 'This link no longer works. Ask for a new one.' };
  const user = result.user;
  const entry =
    purpose === 'invite'
      ? { action: 'user.invite_accepted', summary: `${user.name} accepted the invite` }
      : { action: 'auth.password_reset', summary: `${user.name} set a new password` };
  if (user.tenantId) {
    await writeAudit(
      forTenant(db(), {
        tenantId: user.tenantId,
        traceId: currentTraceId(),
        actor: { type: 'user', userId: user.id, role: user.role },
      }),
      {
        ...entry,
        subjectType: 'user',
        subjectId: user.id,
      },
    );
  } else {
    await writeSystemAudit(system, {
      ...entry,
      tenantId: null,
      actorType: 'operator',
      actorUserId: user.id,
      subjectType: 'user',
      subjectId: user.id,
    });
  }
  redirect(
    `/login?notice=${purpose === 'invite' ? 'invited' : 'reset'}&email=${encodeURIComponent(user.email)}`,
  );
}

export async function resetPasswordAction(
  _previous: SetPasswordState,
  formData: FormData,
): Promise<SetPasswordState> {
  return setPassword('password_reset', formData);
}

export async function acceptInviteAction(
  _previous: SetPasswordState,
  formData: FormData,
): Promise<SetPasswordState> {
  return setPassword('invite', formData);
}
