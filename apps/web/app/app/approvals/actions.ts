'use server';

import { REJECT_REASONS } from '@marsa/core/approval-kinds';
import { askCustomerAboutQuote } from '@marsa/crew';
import { approvalsRepo, tenantsRepo } from '@marsa/db';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { queue } from '@/lib/queue';
import { tracedAction } from '@/lib/request-context';
import { aiRuntime } from '@/lib/ai';
import { businessNow, logger, notifier } from '@/lib/server';
import { requireAppUser } from '@/lib/session';

// Decisions (02 §2.5.3). The engine re-checks everything under a row lock; these actions validate the
// form, speak for the signed-in user (or the operator acting as them, who must confirm), and queue the
// executor, the only code that sends.

export interface DecisionState {
  error: string | null;
  fieldErrors?: Array<{ path: string; message: string }>;
  /** Failed checks the user must confirm ("Approve anyway?", 02 §2.5.2) before trying again. */
  confirmChecks?: string;
}

const nextPath = z
  .string()
  .regex(
    /^\/app(\/approvals(\/[0-9a-f-]{36})?(\?dept=[a-z]+)?|\/shipments\/[A-Za-z0-9-]{1,40}|\/checks\/[0-9a-f-]{36}(\?sent=1)?)?$/,
  )
  .catch('/app/approvals');

async function decider() {
  const { user, scope } = await requireAppUser('/app/approvals');
  const [tenant, rules, now] = await Promise.all([
    tenantsRepo.getTenant(scope),
    tenantsRepo.getRules(scope),
    businessNow(scope),
  ]);
  return {
    user,
    scope,
    rules,
    now,
    timeZone: tenant.timezone,
    approving: { id: user.id, name: user.name, role: user.role, approvalLimitMinor: user.approvalLimitMinor },
  };
}

async function execute(approvalId: string) {
  // A duplicate execution is harmless: the executor claims under a row lock. If queueing fails after the
  // decision committed, the recovery job queues it again (approvals.recover).
  // Someone is watching "Sending…": this goes before any recovery or housekeeping work.
  await queue().send('approval.execute', { approvalId }, { priority: 10 });
}

export const approveAction = tracedAction(
  async (_prev: DecisionState, formData: FormData): Promise<DecisionState> => {
    const id = z.uuid().safeParse(formData.get('id'));
    if (!id.success) return { error: 'This approval no longer exists.' };
    const d = await decider();
    if (d.user.operator && formData.get('operatorConfirmed') !== 'true') {
      return { error: `Confirm that you are deciding as ${d.user.name}.` };
    }
    let edited: unknown;
    const raw = formData.get('editedPayload');
    if (typeof raw === 'string' && raw.trim() !== '') {
      try {
        edited = JSON.parse(raw);
      } catch {
        return { error: 'The edited draft could not be read. Reload and try again.' };
      }
    }
    const result = await approvalsRepo.approveApproval(d.scope, {
      id: id.data,
      user: d.approving,
      rules: d.rules,
      now: d.now,
      timeZone: d.timeZone,
      editedPayload: edited,
      checksConfirmed: formData.get('checksConfirmed') === 'true',
      quick: formData.get('quick') === 'true',
    });
    if (!result.ok) {
      if (result.code === 'confirm_checks') return { error: null, confirmChecks: result.message };
      return { error: result.message, fieldErrors: result.errors };
    }
    if (result.status === 'approved') await execute(id.data);
    redirect(nextPath.parse(formData.get('next')));
  },
);

export const rejectAction = tracedAction(
  async (_prev: DecisionState, formData: FormData): Promise<DecisionState> => {
    const id = z.uuid().safeParse(formData.get('id'));
    if (!id.success) return { error: 'This approval no longer exists.' };
    const reason = z
      .enum(REJECT_REASONS.map((r) => r.key) as [string, ...string[]])
      .safeParse(formData.get('reason'));
    if (!reason.success) return { error: 'Pick a reason.' };
    const d = await decider();
    if (d.user.operator && formData.get('operatorConfirmed') !== 'true') {
      return { error: `Confirm that you are deciding as ${d.user.name}.` };
    }
    const note = String(formData.get('note') ?? '').slice(0, 500);
    const result = await approvalsRepo.rejectApproval(d.scope, {
      id: id.data,
      user: d.approving,
      reason: reason.data as (typeof REJECT_REASONS)[number]['key'],
      note,
      rules: d.rules,
      now: d.now,
      timeZone: d.timeZone,
    });
    if (!result.ok) return { error: result.message };
    redirect(nextPath.parse(formData.get('next')));
  },
);

export const retryAction = tracedAction(
  async (_prev: DecisionState, formData: FormData): Promise<DecisionState> => {
    const id = z.uuid().safeParse(formData.get('id'));
    if (!id.success) return { error: 'This approval no longer exists.' };
    const d = await decider();
    if (d.user.operator && formData.get('operatorConfirmed') !== 'true') {
      return { error: `Confirm that you are sending as ${d.user.name}.` };
    }
    const result = await approvalsRepo.retryFailed(d.scope, {
      id: id.data,
      user: d.approving,
      rules: d.rules,
      now: d.now,
      timeZone: d.timeZone,
      checksConfirmed: formData.get('checksConfirmed') === 'true',
    });
    if (!result.ok) {
      if (result.code === 'confirm_checks') return { error: null, confirmChecks: result.message };
      return { error: result.message };
    }
    await execute(id.data);
    redirect(`/app/approvals/${id.data}`);
  },
);

export interface AskState {
  error: string | null;
}

const AskInput = z.object({
  id: z.uuid(),
  question: z.string().trim().min(3, 'Type the question.').max(300),
});

/**
 * "Ask customer" (02 §2.5.2): the question becomes a separate draft to the customer, written by the
 * Pricing Officer and approved like any send; the quote keeps waiting for its own approval.
 */
export const askCustomerAction = tracedAction(
  async (_prev: AskState, formData: FormData): Promise<AskState> => {
    const parsed = AskInput.safeParse({ id: formData.get('id'), question: formData.get('question') });
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Type the question.' };
    const d = await decider();
    const approval = await approvalsRepo.getApproval(d.scope, parsed.data.id);
    const quoteId = approval?.kind === 'send_quote' ? approval.payload.quoteId : null;
    if (!approval || approval.status !== 'pending' || typeof quoteId !== 'string')
      return { error: 'This quote is no longer waiting.' };
    const asked = await askCustomerAboutQuote(
      {
        scope: d.scope,
        ai: aiRuntime(),
        notifier: notifier(),
        rules: d.rules,
        now: d.now,
        timeZone: d.timeZone,
        log: logger(),
      },
      { quoteId, question: parsed.data.question },
    );
    if (!asked) return { error: 'The customer’s request could not be found to reply to.' };
    redirect(`/app/approvals/${asked.approvalId}`);
  },
);
