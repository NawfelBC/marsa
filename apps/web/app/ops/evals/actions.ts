'use server';

import { goldenRoot, goldenSuites, findRecordingsDir } from '@marsa/ai';
import { asOperator, opsRepo } from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { queue } from '@/lib/queue';
import { tracedAction } from '@/lib/request-context';
import { db } from '@/lib/server';
import { requireOperator } from '@/lib/session';

// "Run suite" (07 §4.10): queues the eval.run job, the same run as `pnpm eval`. Recorded answers by
// default; a live run costs money, so it is named as such and audited.

export interface EvalFormState {
  error: string | null;
  done?: string;
}

const Input = z.object({
  suite: z.string().min(1).max(80),
  provider: z.enum(['fake', 'gemini']),
});

export const runEvalAction = tracedAction(
  async (_prev: EvalFormState, formData: FormData): Promise<EvalFormState> => {
    const operator = await requireOperator();
    const parsed = Input.safeParse({ suite: formData.get('suite'), provider: formData.get('provider') });
    if (!parsed.success) return { error: 'Pick a suite and a provider.' };
    const recordings = findRecordingsDir();
    const suites = recordings ? goldenSuites(goldenRoot(recordings)) : [];
    if (parsed.data.suite !== 'all' && !suites.includes(parsed.data.suite))
      return { error: 'That suite has no golden set.' };
    const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
    await queue().send('eval.run', parsed.data, {
      singletonKey: `eval:${parsed.data.suite}`,
      singletonSeconds: 30,
    });
    await opsRepo.writeOperatorAudit(op, {
      tenantId: null,
      action: 'operator.eval_started',
      summary: `${operator.name} started the ${parsed.data.suite} eval (${parsed.data.provider === 'gemini' ? 'live' : 'recordings'})`,
      details: parsed.data,
    });
    revalidatePath('/ops/evals');
    return { error: null, done: 'Started. The run appears below when it finishes.' };
  },
);
