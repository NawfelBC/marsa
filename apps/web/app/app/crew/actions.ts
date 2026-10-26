'use server';

import { ruleAllowed } from '@marsa/core/memory';
import { memoryRepo, writeAudit } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { tracedAction } from '@/lib/request-context';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';

// "What it learned · n to confirm" (02 §4.1, D20): a manager, the owner or the operator makes a proposed
// rule a rule (worded as they leave it), or ignores it so the same pattern is not proposed for 30 days.

export interface RuleState {
  error: string | null;
  done?: string;
}

async function decider(formData: FormData) {
  const { user, scope } = await requireAppUser('/app/crew');
  if (user.role !== 'owner' && user.role !== 'manager' && !user.operator)
    return { denied: 'Only managers, the owner or the operator can confirm what the crew learned.' } as const;
  if (user.operator && formData.get('operatorConfirmed') !== 'true')
    return { denied: `Confirm that you are acting as ${user.name}.` } as const;
  return { user, scope, now: await businessNow(scope) } as const;
}

const Confirm = z.object({
  id: z.uuid(),
  instruction: z.string().trim().min(5, 'Write the rule in a sentence').max(500),
});

export const confirmRuleAction = tracedAction(
  async (_prev: RuleState, formData: FormData): Promise<RuleState> => {
    const parsed = Confirm.safeParse({ id: formData.get('id'), instruction: formData.get('instruction') });
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check the rule' };
    // Prices, margins and VAT are settings, never rules (D3), even when a person words it.
    if (!ruleAllowed(parsed.data.instruction))
      return { error: 'A rule cannot change prices, margins or VAT: change those in Settings.' };
    const d = await decider(formData);
    if ('denied' in d) return { error: d.denied ?? null };
    const ok = await memoryRepo.confirmProposal(d.scope, {
      id: parsed.data.id,
      userId: d.user.id,
      instruction: parsed.data.instruction,
      now: d.now,
    });
    if (!ok) return { error: 'This proposal was already decided.' };
    await writeAudit(d.scope, {
      action: 'memory.rule_confirmed',
      summary: `${d.user.name} confirmed the rule "${parsed.data.instruction}"`,
      subjectType: 'memory_item',
      subjectId: parsed.data.id,
    });
    revalidatePath('/app/crew');
    return { error: null, done: 'It is a rule now.' };
  },
);

const Id = z.object({ id: z.uuid() });

export const ignoreRuleAction = tracedAction(
  async (_prev: RuleState, formData: FormData): Promise<RuleState> => {
    const parsed = Id.safeParse({ id: formData.get('id') });
    if (!parsed.success) return { error: 'This proposal no longer exists.' };
    const d = await decider(formData);
    if ('denied' in d) return { error: d.denied ?? null };
    const item = await memoryRepo.getMemoryItem(d.scope, parsed.data.id);
    if (!item || !(await memoryRepo.dismissProposal(d.scope, { id: item.id, now: d.now })))
      return { error: 'This proposal was already decided.' };
    await writeAudit(d.scope, {
      action: 'memory.rule_ignored',
      summary: `${d.user.name} ignored the proposed rule "${item.instruction ?? item.title}"`,
      subjectType: 'memory_item',
      subjectId: item.id,
    });
    revalidatePath('/app/crew');
    return { error: null, done: 'Ignored for 30 days.' };
  },
);
