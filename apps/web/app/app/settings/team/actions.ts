'use server';

import { CLIENT_ROLES, DEPARTMENTS } from '@marsa/core/enums';
import { parseMoneyToMinor } from '@marsa/core/format';
import { canManageTeam } from '@marsa/core/roles';
import { usersRepo } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { sendInviteEmail } from '@/lib/invite-email';
import { tracedAction } from '@/lib/request-context';
import { clock, logger } from '@/lib/server';
import { requireAppUser } from '@/lib/session';

// Team and access (02 §2.11 `team`): owners only. Every action re-checks the role on the server.

export interface TeamFormState {
  ok: boolean;
  message: string | null;
  fieldErrors?: Record<string, string>;
}

async function requireTeamManager() {
  const ctx = await requireAppUser('/app/settings/team');
  if (!canManageTeam(ctx.user)) notFound();
  return ctx;
}

const optionalDepartment = z
  .string()
  .transform((v) => (v === '' ? null : v))
  .pipe(z.enum(DEPARTMENTS).nullable());

const InviteInput = z.object({
  name: z.string().trim().min(2, 'Enter their name.').max(120),
  email: z.string().trim().email('Enter a valid email address.'),
  role: z.enum(CLIENT_ROLES, { message: 'Pick a role.' }),
  department: optionalDepartment,
});

function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) out[String(issue.path[0])] ??= issue.message;
  return out;
}

export const inviteUserAction = tracedAction(
  async (_previous: TeamFormState, formData: FormData): Promise<TeamFormState> => {
    const { user, scope } = await requireTeamManager();
    const parsed = InviteInput.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { ok: false, message: null, fieldErrors: fieldErrors(parsed.error) };
    const result = await usersRepo.inviteUser(scope, parsed.data, clock.now());
    if (!result.ok) {
      return {
        ok: false,
        message: null,
        fieldErrors: {
          email:
            result.error === 'on_team'
              ? 'This person is already on your team.'
              : "This email can't be invited. Ask your operator for help.",
        },
      };
    }
    try {
      await sendInviteEmail({
        userId: result.userId,
        tenantId: scope.tenantId,
        name: parsed.data.name,
        inviterName: user.name,
        tenantName: user.tenantName ?? 'your company',
        rawToken: result.rawToken,
      });
    } catch (err) {
      logger().error({ event: 'team.invite_email_failed', err });
      revalidatePath('/app/settings/team');
      return {
        ok: false,
        message: `${parsed.data.name} was added, but the invite email could not be sent. Use "Resend invite".`,
      };
    }
    revalidatePath('/app/settings/team');
    return { ok: true, message: `Invite sent to ${parsed.data.email}.` };
  },
);

export const resendInviteAction = tracedAction(async (formData: FormData): Promise<void> => {
  const { user, scope } = await requireTeamManager();
  const parsedId = z.uuid().safeParse(formData.get('userId'));
  if (!parsedId.success) notFound();
  const userId = parsedId.data;
  const member = await usersRepo.getUser(scope, userId);
  if (!member) notFound();
  const reissued = await usersRepo.reissueInvite(scope, userId, clock.now());
  if (reissued) {
    // A mail server that fails is logged (and in /ops errors), not an error page: the owner can resend.
    await sendInviteEmail({
      userId,
      tenantId: scope.tenantId,
      name: member.name,
      inviterName: user.name,
      tenantName: user.tenantName ?? 'your company',
      rawToken: reissued.rawToken,
    }).catch((err: unknown) => logger().error({ event: 'team.invite_email_failed', err }));
  }
  revalidatePath('/app/settings/team');
});

const UpdateInput = z.object({
  userId: z.uuid(),
  role: z.enum(CLIENT_ROLES),
  department: optionalDepartment,
  approvalLimit: z.string().trim(),
  whatsappPhone: z
    .string()
    .trim()
    .transform((v) => (v === '' ? null : v.replace(/[\s-]/g, '')))
    .pipe(
      z
        .string()
        .regex(/^\+\d{8,15}$/, 'Use the international format, like +971501234567.')
        .nullable(),
    ),
});

export const updateUserAction = tracedAction(
  async (_previous: TeamFormState, formData: FormData): Promise<TeamFormState> => {
    const { scope } = await requireTeamManager();
    const parsed = UpdateInput.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { ok: false, message: null, fieldErrors: fieldErrors(parsed.error) };
    let approvalLimitMinor: number | null = null;
    if (parsed.data.approvalLimit !== '') {
      approvalLimitMinor = parseMoneyToMinor(parsed.data.approvalLimit, 'AED');
      if (approvalLimitMinor === null || approvalLimitMinor < 0) {
        return {
          ok: false,
          message: null,
          fieldErrors: {
            approvalLimit: 'Enter an amount in AED, like 50,000, or leave empty for the role default.',
          },
        };
      }
    }
    const taken = parsed.data.whatsappPhone
      ? await usersRepo.whatsappInUse(scope, parsed.data.whatsappPhone, parsed.data.userId)
      : null;
    if (taken)
      return {
        ok: false,
        message: null,
        fieldErrors: {
          whatsappPhone:
            taken === 'colleague'
              ? 'This WhatsApp number belongs to a colleague.'
              : 'This WhatsApp number belongs to a customer or partner contact.',
        },
      };
    const result = await usersRepo.updateUser(scope, parsed.data.userId, {
      role: parsed.data.role,
      department: parsed.data.department,
      approvalLimitMinor,
      whatsappPhone: parsed.data.whatsappPhone,
    });
    if (!result.ok) {
      return {
        ok: false,
        message:
          result.error === 'last_owner'
            ? 'The company needs at least one active owner.'
            : 'This person is no longer on the team.',
      };
    }
    revalidatePath('/app/settings/team');
    return { ok: true, message: 'Saved.' };
  },
);

export const setUserActiveAction = tracedAction(
  async (_previous: TeamFormState, formData: FormData): Promise<TeamFormState> => {
    const { user, scope } = await requireTeamManager();
    const parsedId = z.uuid().safeParse(formData.get('userId'));
    if (!parsedId.success) notFound();
    const userId = parsedId.data;
    const active = formData.get('active') === 'true';
    if (!active && userId === user.id)
      return { ok: false, message: "You can't deactivate your own account." };
    const result = await usersRepo.setUserActive(scope, userId, active);
    if (!result.ok) {
      return {
        ok: false,
        message:
          result.error === 'last_owner'
            ? 'The company needs at least one active owner.'
            : 'This person is no longer on the team.',
      };
    }
    revalidatePath('/app/settings/team');
    return { ok: true, message: active ? 'Reactivated.' : 'Deactivated. They are signed out everywhere.' };
  },
);
