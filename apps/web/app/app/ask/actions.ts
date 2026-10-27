'use server';

import { DEMO_AI_LIMIT_REACHED } from '@marsa/core/copy';
import { isRoleInPackage } from '@marsa/core/crew';
import { AiUnavailable, askQuestion } from '@marsa/crew';
import { knowledgeRepo, tenantsRepo } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { aiRuntime } from '@/lib/ai';
import { tracedAction } from '@/lib/request-context';
import { businessNow } from '@/lib/server';
import { allow } from '@/lib/rate-limit';
import { requireAppUser } from '@/lib/session';

// The Knowledge Officer's screen (02 §3.13): a staff member asks, the answer comes from the company's
// own documents with its sources, or "I couldn't find this"; the person who asked says if it helped.

export interface AskState {
  error: string | null;
  asked?: number;
}

const Question = z
  .string()
  .trim()
  .min(3, 'Type a question')
  .max(1000, 'Keep the question under 1,000 characters');

export const askAction = tracedAction(async (prev: AskState, formData: FormData): Promise<AskState> => {
  const parsed = Question.safeParse(formData.get('question'));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Type a question' };
  const { user, scope } = await requireAppUser('/app/ask');
  if (user.operator) return { error: 'Operators read questions on /ops; asking is for the team.' };
  if (!allow('ask', user.id))
    return { error: 'That is a lot of questions at once. Wait a minute, then ask again.' };
  const [tenant, rules, now, mode] = await Promise.all([
    tenantsRepo.getTenant(scope),
    tenantsRepo.getRules(scope),
    businessNow(scope),
    tenantsRepo.crewMode(scope, 'knowledge_officer'),
  ]);
  // Only a hired, working Knowledge Officer answers (and spends AI on it).
  if (!isRoleInPackage('knowledge_officer', tenant.package) || mode === null || mode === 'off')
    return { error: 'The Knowledge Officer is not working for your company.' };
  try {
    await askQuestion(
      {
        scope,
        ai: aiRuntime(),
        rules,
        now,
        refPrefix: tenant.refPrefix,
        userId: user.id,
        userRole: [user.role, user.department].filter(Boolean).join(', '),
      },
      parsed.data,
    );
  } catch (error) {
    // The demo's daily AI cap (B94) is expected, not a fault: say so instead of the error page.
    if (error instanceof AiUnavailable && error.message === DEMO_AI_LIMIT_REACHED)
      return { error: DEMO_AI_LIMIT_REACHED };
    throw error;
  }
  revalidatePath('/app/ask');
  return { error: null, asked: (prev.asked ?? 0) + 1 };
});

const Helpful = z.object({ questionId: z.uuid(), helpful: z.enum(['yes', 'no']) });

export const helpfulAction = tracedAction(async (_prev: AskState, formData: FormData): Promise<AskState> => {
  const parsed = Helpful.safeParse({
    questionId: formData.get('questionId'),
    helpful: formData.get('helpful'),
  });
  if (!parsed.success) return { error: 'This answer no longer exists.' };
  const { user, scope } = await requireAppUser('/app/ask');
  const ok = await knowledgeRepo.setHelpful(scope, {
    id: parsed.data.questionId,
    userId: user.id,
    helpful: parsed.data.helpful === 'yes',
  });
  revalidatePath('/app/ask');
  return ok ? { error: null } : { error: 'Only the person who asked can rate an answer.' };
});
