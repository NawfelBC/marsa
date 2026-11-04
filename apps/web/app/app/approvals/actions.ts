'use server';

import { rateMemoryOf, REJECT_REASONS } from '@marsa/core/approval-kinds';
import { canDecide } from '@marsa/core/approvals';
import { askCustomerAboutQuote } from '@marsa/crew';
import { approvalsRepo, tenantsRepo } from '@marsa/db';
import { revalidatePath } from 'next/cache';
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
    /^\/app(\/approvals(\/[0-9a-f-]{36})?(\?dept=[a-z]+)?|\/shipments\/[A-Za-z0-9-]{1,40}|\/checks\/[0-9a-f-]{36}(\?sent=1)?|\/invoices\/[0-9a-f-]{36}(\?approved=1)?|\/quotes\/[0-9a-f-]{36})?$/,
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
      rateConfirmed: formData.get('rateConfirmed') === 'true',
    });
    if (!result.ok) {
      if (result.code === 'confirm_checks') return { error: null, confirmChecks: result.message };
      return { error: result.message, fieldErrors: result.errors };
    }
    if (result.status === 'approved') await execute(id.data);
    // B102: an email the person now sends from their own mailbox stays on screen with its send actions.
    if (result.handSend) redirect(`/app/approvals/${id.data}`);
    redirect(nextPath.parse(formData.get('next')));
  },
);

/** B102: the person sent an approved email from their own mailbox. */
export const markSentAction = tracedAction(
  async (_prev: DecisionState, formData: FormData): Promise<DecisionState> => {
    const id = z.uuid().safeParse(formData.get('id'));
    if (!id.success) return { error: 'This approval no longer exists.' };
    const d = await decider();
    // Marking sent is a decision with effects (the quote counts as sent, follow-ups start): an operator
    // acting as a user confirms it, as for approve, reject and retry (07 §4.8, B125).
    if (d.user.operator && formData.get('operatorConfirmed') !== 'true') {
      return { error: `Confirm that you are sending as ${d.user.name}.` };
    }
    const result = await approvalsRepo.markHandSent(d.scope, {
      id: id.data,
      user: { id: d.approving.id, name: d.approving.name },
      now: d.now,
    });
    if (!result.ok) return { error: result.message };
    revalidatePath(`/app/approvals/${id.data}`);
    return { error: null };
  },
);

export interface BulkState {
  error: string | null;
  done?: string;
}

const BulkIds = z.array(z.uuid()).min(1).max(50);

/**
 * Several chases approved at once (02 §2.5.3, `approvals.bulkApproveKinds`): each one is still decided on
 * its own, under its own lock and audit entry, so one that changed or was decided meanwhile is skipped.
 */
export const bulkApproveAction = tracedAction(
  async (_prev: BulkState, formData: FormData): Promise<BulkState> => {
    const ids = BulkIds.safeParse(formData.getAll('id'));
    if (!ids.success) return { error: 'Tick the chases to send first.' };
    const d = await decider();
    if (!d.rules.approvals.bulkApproveKinds.includes('send_chase'))
      return { error: 'Approving several chases at once is switched off in Settings › Approvals.' };
    if (d.user.operator && formData.get('operatorConfirmed') !== 'true') {
      return { error: `Confirm that you are deciding as ${d.user.name}.` };
    }
    let approved = 0;
    const skipped: string[] = [];
    for (const id of new Set(ids.data)) {
      const approval = await approvalsRepo.getApproval(d.scope, id);
      // Only chases: anything else needs its own look.
      if (!approval || approval.kind !== 'send_chase') {
        skipped.push(approval?.title ?? 'An approval');
        continue;
      }
      // `quick`: a chase that could only be copied (draft-only mode) is refused, never counted as sent.
      const result = await approvalsRepo.approveApproval(d.scope, {
        id,
        user: d.approving,
        rules: d.rules,
        now: d.now,
        timeZone: d.timeZone,
        quick: true,
      });
      if (!result.ok) {
        skipped.push(approval.title);
        continue;
      }
      if (result.status === 'approved' && !result.repeat) await execute(id);
      approved += 1;
    }
    if (approved === 0) return { error: `Nothing was approved: ${skipped.join('; ')}.` };
    revalidatePath('/app/approvals');
    // Mission Control's "Send all chases" row (its count and the nav badge change too).
    revalidatePath('/app');
    return {
      error: null,
      done: `${approved} chase${approved === 1 ? '' : 's'} approved${
        skipped.length ? `; left for you to look at: ${skipped.join('; ')}` : ''
      }.`,
    };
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

export interface AskPartnersState {
  error: string | null;
  done?: string;
}

/**
 * "Ask partners for fresh rates" on a quote priced from rate memory (02 §3.6b): the Procurement Officer
 * drafts the usual rate requests (one approval); the memory draft stays until their rates arrive.
 */
export const askPartnersAction = tracedAction(
  async (_prev: AskPartnersState, formData: FormData): Promise<AskPartnersState> => {
    const quoteId = z.uuid().safeParse(formData.get('quoteId'));
    if (!quoteId.success) return { error: 'This quote no longer exists.' };
    const d = await decider();
    if (d.user.operator && formData.get('operatorConfirmed') !== 'true') {
      return { error: `Confirm that you are deciding as ${d.user.name}.` };
    }
    const pending = await approvalsRepo.pendingForSubject(d.scope, {
      subjectType: 'quote',
      subjectId: quoteId.data,
      kind: 'send_quote',
    });
    if (!pending || !rateMemoryOf(pending.payload))
      return { error: 'This quote is not priced from rate memory.' };
    // Only someone who may decide this quote turns its draft into rate requests.
    const approval = await approvalsRepo.getApproval(d.scope, pending.id);
    const check = approval
      ? canDecide(
          d.approving,
          {
            kind: approval.kind,
            amountMinor: approval.amountMinor,
            belowMarginFloor: approval.payload.belowMarginFloor === true,
          },
          d.rules,
        )
      : { allowed: false, reason: 'This approval no longer exists.' };
    if (!check.allowed) return { error: check.reason ?? 'You cannot decide this quote.' };
    if ((await tenantsRepo.crewMode(d.scope, 'procurement_officer')) !== 'normal')
      return { error: 'The Procurement Officer is not working for your company: ask partners yourself.' };
    await queue().send('rates.request', { quoteId: quoteId.data });
    revalidatePath(`/app/approvals/${pending.id}`);
    return {
      error: null,
      done: 'Asked. The Procurement Officer is drafting the requests: they appear in Approvals in a moment.',
    };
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

export interface AddSupplierState {
  error: string | null;
  done?: string;
}

const AddSupplier = z.object({ approvalId: z.uuid(), partnerId: z.uuid({ message: 'Choose a supplier' }) });

/**
 * "Add a supplier" to a batch of rate requests still waiting (M15, B251): the Procurement Officer drafts
 * their request and it joins this approval. Only someone who may decide the batch adds to it.
 */
export const addSupplierAction = tracedAction(
  async (_prev: AddSupplierState, formData: FormData): Promise<AddSupplierState> => {
    const parsed = AddSupplier.safeParse({
      approvalId: formData.get('approvalId'),
      partnerId: formData.get('partnerId'),
    });
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Choose a supplier.' };
    const d = await decider();
    if (d.user.operator && formData.get('operatorConfirmed') !== 'true')
      return { error: `Confirm that you are deciding as ${d.user.name}.` };
    const approval = await approvalsRepo.getApproval(d.scope, parsed.data.approvalId);
    if (!approval || approval.kind !== 'send_rate_requests' || approval.status !== 'pending')
      return { error: 'This batch is no longer waiting for approval.' };
    const check = canDecide(
      d.approving,
      { kind: approval.kind, amountMinor: approval.amountMinor, belowMarginFloor: false },
      d.rules,
    );
    if (!check.allowed) return { error: check.reason ?? 'You cannot decide this batch.' };
    await queue().send(
      'rates.add_supplier',
      { approvalId: approval.id, partnerId: parsed.data.partnerId },
      { singletonKey: `add-supplier:${approval.id}:${parsed.data.partnerId}`, singletonSeconds: 60 },
    );
    revalidatePath(`/app/approvals/${approval.id}`);
    return { error: null, done: 'Adding. Their email appears in this batch in a moment.' };
  },
);
