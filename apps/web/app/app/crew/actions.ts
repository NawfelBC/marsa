'use server';

import { CREW, CREW_ROLE_KEYS } from '@marsa/core/crew';
import { CREW_PROMPTS, MODE_LABEL, canSwitchMode } from '@marsa/core/crew-modes';
import { CREW_MODES } from '@marsa/core/enums';
import { actionFromInstruction, quotePreferences, ruleAllowed } from '@marsa/core/memory';
import { memoryRepo, tenantsRepo, writeAudit } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { queue } from '@/lib/queue';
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
    const item = await memoryRepo.getMemoryItem(d.scope, parsed.data.id);
    if (!item) return { error: 'This proposal no longer exists.' };
    // What code applies follows the person's words: "cheapest option first" orders the options, "quote …
    // in USD" sets the currency; a rule worded otherwise is used in prompts only (02 §4.1).
    const action =
      item.crewRoleKey === 'pricing_officer' ? actionFromInstruction(parsed.data.instruction) : undefined;
    const ok = await memoryRepo.confirmProposal(d.scope, {
      id: item.id,
      userId: d.user.id,
      instruction: parsed.data.instruction,
      ...(action !== undefined ? { action } : {}),
      now: d.now,
    });
    if (!ok) return { error: 'This proposal was already decided.' };
    await writeAudit(d.scope, {
      action: 'memory.rule_confirmed',
      summary: `${d.user.name} confirmed the rule "${parsed.data.instruction}"`,
      subjectType: 'memory_item',
      subjectId: parsed.data.id,
    });
    // Quotes waiting for this customer are drafted again in the new order (a double click queues one).
    if (action && quotePreferences([action]).optionOrder) {
      await queue().send(
        'quote.redraft_for_rule',
        { memoryId: item.id },
        { singletonKey: `redraft:${item.id}`, singletonSeconds: 60 },
      );
    }
    revalidatePath('/app/crew');
    return {
      error: null,
      done: action?.optionOrder
        ? 'It is a rule now. Waiting quotes are being drafted again.'
        : 'It is a rule now.',
    };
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

const Switch = z.object({ id: z.uuid(), active: z.enum(['true', 'false']) });

/** A confirmed rule switched off (or on again) by a manager, the owner or the operator; audited. */
export const switchRuleAction = tracedAction(
  async (_prev: RuleState, formData: FormData): Promise<RuleState> => {
    const parsed = Switch.safeParse({ id: formData.get('id'), active: formData.get('active') });
    if (!parsed.success) return { error: 'This rule no longer exists.' };
    const d = await decider(formData);
    if ('denied' in d) return { error: d.denied ?? null };
    const active = parsed.data.active === 'true';
    const rule = await memoryRepo.setRuleActive(d.scope, { id: parsed.data.id, active, now: d.now });
    if (!rule) return { error: 'This rule no longer exists.' };
    await writeAudit(d.scope, {
      action: active ? 'memory.rule_on' : 'memory.rule_off',
      summary: `${d.user.name} switched ${active ? 'on' : 'off'} the rule "${rule.instruction ?? rule.title}"`,
      subjectType: 'memory_item',
      subjectId: parsed.data.id,
    });
    revalidatePath('/app/crew');
    return { error: null, done: active ? 'The rule is on again.' : 'The rule is off.' };
  },
);

export interface ModeState {
  error: string | null;
  done?: string;
}

const Mode = z.object({ roleKey: z.enum(CREW_ROLE_KEYS), mode: z.enum(CREW_MODES) });
const GOLDEN_WINDOW = 30 * 86_400_000;

/**
 * The crew member's mode (D9): owners and managers between Paused and Drafts only, or down from Active;
 * Active needs the operator and the company's golden test passed in the last 30 days (demo exempt).
 */
export const setCrewModeAction = tracedAction(
  async (_prev: ModeState, formData: FormData): Promise<ModeState> => {
    const parsed = Mode.safeParse({ roleKey: formData.get('roleKey'), mode: formData.get('mode') });
    if (!parsed.success) return { error: 'Choose a mode.' };
    const { user, scope } = await requireAppUser('/app/crew');
    if (user.operator && formData.get('operatorConfirmed') !== 'true')
      return { error: `Confirm that you are acting as ${user.name}.` };
    const { roleKey, mode } = parsed.data;
    const from = await tenantsRepo.crewMode(scope, roleKey);
    if (from === null) return { error: `The ${CREW[roleKey].title} is not hired.` };
    const now = await businessNow(scope);
    const actor = user.operator
      ? 'operator'
      : user.role === 'owner' || user.role === 'manager'
        ? user.role
        : 'staff';
    const decision = canSwitchMode({
      from,
      to: mode,
      actor,
      isDemo: user.tenantIsDemo,
      goldenPassed:
        mode === 'normal' && actor === 'operator' && !user.tenantIsDemo
          ? await tenantsRepo.goldenTestPassed(scope, {
              suites: CREW_PROMPTS[roleKey],
              since: new Date(now.getTime() - GOLDEN_WINDOW),
            })
          : false,
    });
    if (!decision.ok) return { error: decision.reason };
    const who = user.operator ? `${user.operator.name} (operator)` : user.name;
    const before = await tenantsRepo.setCrewMode(scope, {
      roleKey,
      mode,
      summary: `${who} set the ${CREW[roleKey].title} to ${MODE_LABEL[mode]} (was ${MODE_LABEL[from]})`,
      now,
    });
    if (before === null) return { error: `The ${CREW[roleKey].title} is not hired.` };
    revalidatePath('/app/crew');
    revalidatePath(`/app/crew/${roleKey}`);
    return { error: null, done: `${CREW[roleKey].title}: ${MODE_LABEL[mode]}.` };
  },
);
