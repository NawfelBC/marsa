import { callAi, type AiRuntime } from '@marsa/ai';
import type { CrewRoleKey } from '@marsa/core/crew';
import type { Rules } from '@marsa/core/rules';
import { supplierInvoicesRepo, type TenantDb } from '@marsa/db';
import { AiUnavailable } from '../operations-coordinator/process-message';

// Charge codes for invoice lines (02 §3.4, §3.10 step 2): the organisation's cached mappings first; the
// AI (`invoice.map_charge_codes`) maps only new descriptions, among the tenant's codes; confident
// answers join the cache. Supplier and customer lines keep separate caches. Without an answer a line
// has no code.

const normDescription = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

export async function chargeCodesFor(
  deps: { scope: TenantDb; ai: AiRuntime; rules: Rules; jobId?: string },
  ctx: { tenantId: string; traceId: string; crewRoleKey: CrewRoleKey; anchor: Date | null },
  input: {
    organizationId: string | null;
    sourceKind: 'supplier_invoice' | 'customer_invoice';
    descriptions: string[];
  },
): Promise<Array<string | null>> {
  const { organizationId, sourceKind, descriptions } = input;
  if (descriptions.length === 0) return [];
  const table = deps.rules.invoices.chargeCodes;
  const cache = new Map(
    (await supplierInvoicesRepo.cachedChargeCodes(deps.scope, organizationId, sourceKind)).map((c) => [
      c.normalizedDescription,
      c.chargeCode,
    ]),
  );
  const out: Array<string | null> = descriptions.map((d) => cache.get(normDescription(d)) ?? null);
  const missing = descriptions
    .map((d, index) => ({ index, description: d }))
    .filter((l) => out[l.index] === null && l.description);
  if (missing.length === 0) return out;
  const answer = await callAi(deps.ai, {
    ctx,
    promptKey: 'invoice.map_charge_codes',
    input: {
      source: sourceKind,
      lines: missing.slice(0, 60),
      chargeCodes: table.map((c) => ({
        code: c.code,
        name: c.name,
        vatCategory: c.vatCategory,
        aliases: c.aliases,
      })),
      cachedMappings: [...cache]
        .slice(0, 50)
        .map(([normalizedDescription, chargeCode]) => ({ normalizedDescription, chargeCode })),
    },
    ...(deps.jobId ? { jobId: deps.jobId } : {}),
    memoryScope: { organizationId },
  });
  if (!answer.ok) {
    if (answer.error.retryable) throw new AiUnavailable(answer.error.message);
    return out;
  }
  const categories = new Map(table.map((c) => [c.code, c.vatCategory]));
  const learned: Array<{
    normalizedDescription: string;
    chargeCode: string;
    vatCategory: 'standard' | 'zero' | 'exempt' | 'out_of_scope';
    confidence: number;
  }> = [];
  for (const l of answer.data.lines) {
    if (l.chargeCode === null || l.confidence < 0.7) continue;
    out[l.index] = l.chargeCode;
    learned.push({
      normalizedDescription: normDescription(descriptions[l.index]!),
      chargeCode: l.chargeCode,
      vatCategory: categories.get(l.chargeCode)!,
      confidence: l.confidence,
    });
  }
  await supplierInvoicesRepo.saveChargeCodes(deps.scope, { organizationId, sourceKind, mappings: learned });
  return out;
}
