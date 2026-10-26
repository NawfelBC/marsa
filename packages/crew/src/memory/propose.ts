import { callAi, type AiRuntime } from '@marsa/ai';
import type { CrewRoleKey } from '@marsa/core/crew';
import { changeSignature, patternCandidates, ruleAllowed } from '@marsa/core/memory';
import { displayOrganizationName } from '@marsa/core/names';
import { memoryRepo, organizationsRepo, writeAudit, type TenantDb } from '@marsa/db';
import type { Logger } from '@marsa/observability';
import { AiUnavailable } from '../operations-coordinator/process-message';

// What the crew learns (02 §4.1, D20), every night: the corrections of the last 90 days grouped by crew
// member, prompt and customer; where 3 of the last 4 changed the same thing, `memory.propose_rule`
// words a rule. It waits, inactive, for a manager or the operator to confirm it. A rule about prices,
// margins or VAT is never proposed (those are settings); a group the AI found no rule in, or a person
// dismissed, stays quiet for 30 days.

export interface MemoryDeps {
  scope: TenantDb;
  ai: AiRuntime;
  now: Date;
  jobId?: string;
  log?: Logger;
}

const DAY = 86_400_000;
const PER_NIGHT = 10;

/** The changed fields as text, both sides ("message.body: Dear Hassan…"), for the prompt. */
function changedText(value: unknown, paths: string[]): string {
  const at = (v: unknown, path: string): unknown =>
    path.split('.').reduce<unknown>((o, k) => {
      if (Array.isArray(o))
        return o.map((x) => (x && typeof x === 'object' ? (x as Record<string, unknown>)[k] : undefined));
      return o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined;
    }, v);
  return paths
    .map((p) => {
      const v = at(value, p);
      return `${p}: ${typeof v === 'string' ? v : JSON.stringify(v ?? null)}`;
    })
    .join('\n')
    .slice(0, 1500);
}

export async function proposeRules(deps: MemoryDeps): Promise<{ proposed: number; noRule: number }> {
  const { scope, now } = deps;
  const corrections = await memoryRepo.correctionsSince(scope, new Date(now.getTime() - 90 * DAY));
  const candidates = patternCandidates(corrections, await memoryRepo.quietGroups(scope, now)).slice(
    0,
    PER_NIGHT,
  );
  let proposed = 0;
  let noRule = 0;
  for (const c of candidates) {
    const org = c.organizationId ? await organizationsRepo.getOrganization(scope, c.organizationId) : null;
    const answer = await callAi(deps.ai, {
      ctx: {
        tenantId: scope.tenantId,
        traceId: scope.ctx.traceId,
        crewRoleKey: c.crewRoleKey as CrewRoleKey,
      },
      promptKey: 'memory.propose_rule',
      input: {
        crewRoleKey: c.crewRoleKey,
        promptKey: c.promptKey,
        customerName: org ? displayOrganizationName(org.name) : null,
        corrections: c.corrections.slice(0, 10).map((x) => {
          const changed = changeSignature(x.before, x.after);
          return { before: changedText(x.before, changed), after: changedText(x.after, changed), changed };
        }),
      },
      ...(deps.jobId ? { jobId: deps.jobId } : {}),
    });
    if (!answer.ok && answer.error.retryable) throw new AiUnavailable(answer.error.message);
    const instruction = answer.ok ? answer.data.instruction?.trim() : null;
    const base = {
      crewRoleKey: c.crewRoleKey as CrewRoleKey,
      promptKey: c.promptKey,
      organizationId: c.organizationId,
      now,
    };
    if (!answer.ok || !answer.data.propose || !instruction || !ruleAllowed(instruction)) {
      await memoryRepo.markNoRule(scope, {
        ...base,
        reason: !answer.ok
          ? 'The proposal could not be read'
          : instruction && !ruleAllowed(instruction)
            ? 'The pattern was about prices, margins or VAT: those are settings'
            : (answer.data.notes ?? 'No rule in this pattern'),
      });
      noRule++;
      continue;
    }
    const id = await memoryRepo.proposeRule(scope, {
      ...base,
      instruction,
      evidence: `${c.corrections.length} of the last ${Math.max(c.corrections.length, 4)} similar edits`,
      correctionIds: c.corrections.map((x) => x.id),
      signature: c.signature,
    });
    await writeAudit(scope, {
      action: 'memory.rule_proposed',
      summary: `A rule to confirm: "${instruction}"`,
      subjectType: 'memory_item',
      subjectId: id,
      feed: true,
    });
    proposed++;
  }
  return { proposed, noRule };
}
