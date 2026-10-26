import { payloadDiff } from './approval-kinds';

// What the crew learns (02 §4.1, D20): the nightly job finds groups of similar corrections (same crew
// member, prompt and customer) where 3 of the last 4 changed the same thing, and only those go to
// `memory.propose_rule`. A rule never touches prices, margins or VAT; a proposal that does is refused.

export interface Correction {
  id: string;
  crewRoleKey: string;
  promptKey: string;
  organizationId: string | null;
  before: unknown;
  after: unknown;
  createdAt: Date;
}

export interface PatternCandidate {
  crewRoleKey: string;
  promptKey: string;
  organizationId: string | null;
  /** The fields every correction in the pattern changed ("message.body", "recommendedOptionId"). */
  signature: string[];
  corrections: Correction[];
}

/** What a correction changed, at the field level ("message.body", "recommendedOptionId"). */
export function changeSignature(before: unknown, after: unknown): string[] {
  return [
    ...new Set(
      payloadDiff(before, after)
        // Array positions collapse ("options.0.label" → "options.label"): a reorder is one change.
        .map((d) => d.path.replace(/\.\d+(?=\.|$)/g, ''))
        .filter((p) => p !== 'draft'),
    ),
  ].sort();
}

/**
 * Groups worth a rule proposal: per crew member, prompt and customer, the last 4 corrections, of which
 * at least 3 share one change signature. `quiet` are the groups a person dismissed in the last 30 days
 * or that already have a rule (keyed `crew|prompt|organization`).
 */
export function patternCandidates(corrections: Correction[], quiet: Set<string>): PatternCandidate[] {
  const groups = new Map<string, Correction[]>();
  for (const c of corrections) {
    const key = groupKey(c);
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  const out: PatternCandidate[] = [];
  for (const [key, list] of groups) {
    if (quiet.has(key)) continue;
    const last4 = [...list].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, 4);
    if (last4.length < 3) continue;
    const bySignature = new Map<string, Correction[]>();
    for (const c of last4) {
      const sig = changeSignature(c.before, c.after).join(',');
      if (!sig) continue;
      bySignature.set(sig, [...(bySignature.get(sig) ?? []), c]);
    }
    const [sig, same] = [...bySignature.entries()].sort((a, b) => b[1].length - a[1].length)[0] ?? ['', []];
    if (same.length < 3) continue;
    const first = same[0]!;
    out.push({
      crewRoleKey: first.crewRoleKey,
      promptKey: first.promptKey,
      organizationId: first.organizationId,
      signature: sig.split(','),
      corrections: same,
    });
  }
  return out;
}

export const groupKey = (c: Pick<Correction, 'crewRoleKey' | 'promptKey' | 'organizationId'>) =>
  `${c.crewRoleKey}|${c.promptKey}|${c.organizationId ?? ''}`;

const MONEY_ACTION =
  /\b(discount|increase|reduce|lower|raise|add|charge|waive|markup|mark-up|margin|round)\b/i;
// A time or a count ('1–2 days', 'by Thursday') is not money: only amounts, rates and taxes are.
const MONEY_THING = /\b(aed|usd|eur|sar|price|prices|rate|rates|cost|costs|fee|fees|vat|tax|percent)\b|%/i;

/**
 * A proposed rule that would change prices, margins or VAT is refused (06 §10 memory.propose_rule): those
 * are settings. Wording, order, greetings and signatures pass ("Write 'all-in' next to every price").
 */
export function ruleAllowed(instruction: string): boolean {
  // Numbers in a sentence about time or weight ("1 to 2 days", "by 14:00") are not money; a bare
  // number next to a money action anywhere else is ("Add 350 to every quote").
  const aboutTime = /\b(days?|hours?|weeks?|minutes?|kg|tonnes?|cbm|pallets?|am|pm)\b|\d{1,2}:\d{2}/i.test(
    instruction,
  );
  return !(
    MONEY_ACTION.test(instruction) &&
    (MONEY_THING.test(instruction) || (!aboutTime && /\d/.test(instruction)))
  );
}
