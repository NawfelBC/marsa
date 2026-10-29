import { median } from '@marsa/core/metrics';
import { newTraceId } from '@marsa/core/trace';
import { callAi, type AiRuntime } from '../call';
import type { PromptKey } from '../prompts/definitions';
import type { Tier } from '../provider/types';
import { actualValue, type GoldenCase } from './golden';
import { confusion, scoreField, type FieldScore } from './scorers';

// The eval runner (06 §14, 10-testing §4.2): every case through the real callAi() path, scored field by
// field, with the thresholds that gate a prompt version.

export interface CaseResult {
  id: string;
  passed: boolean;
  fields: FieldScore[];
  aiCallId: string | null;
  /** Every attempt of the case (retries, repairs, escalation) shares it. */
  traceId: string;
  error: string | null;
  latencyMs: number | null;
  costUsd: number | null;
  model: string | null;
  output: unknown;
}

export interface EvalSummary {
  suite: string;
  cases: number;
  passed: number;
  passRate: number;
  fields: Array<{ field: string; critical: boolean; accuracy: number; threshold: number; passed: boolean }>;
  classification: ReturnType<typeof confusion> | null;
  classificationChecks: string[];
  costUsd: number;
  latencyP50Ms: number | null;
  latencyP95Ms: number | null;
  thresholdsPassed: boolean;
  failures: string[];
}

export interface RunOptions {
  suite: PromptKey;
  cases: GoldenCase[];
  promptVersion?: number;
  /** Model per tier (--models fast=…,smart=…). */
  models?: Partial<Record<Tier, string>>;
  provider?: 'gemini' | 'fake';
  onCase?: (result: CaseResult) => Promise<void> | void;
}

/** Field accuracy a suite needs (10-testing §4): critical fields and the others. */
export const EVAL_THRESHOLDS = { critical: 0.98, other: 0.95 } as const;
const CRITICAL_THRESHOLD = EVAL_THRESHOLDS.critical;
const OTHER_THRESHOLD = EVAL_THRESHOLDS.other;

function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)]!;
}

export async function runEvalCases(runtime: AiRuntime, options: RunOptions): Promise<CaseResult[]> {
  const tier = runtime.registry.get(options.suite, options.promptVersion).tier;
  const results: CaseResult[] = [];
  for (const c of options.cases) {
    const started = Date.now();
    const traceId = newTraceId();
    let outcome: Awaited<ReturnType<typeof callAi>>;
    try {
      outcome = await callAi(runtime, {
        ctx: { tenantId: null, traceId },
        promptKey: options.suite,
        input: c.input as never,
        files: c.files,
        subject: { type: 'eval', id: c.id },
        overrides: {
          promptVersion: options.promptVersion,
          model: options.models?.[tier],
          provider: options.provider,
        },
      });
    } catch (err) {
      // A missing recording or an invalid console case fails that case, not the whole run.
      const result: CaseResult = {
        id: c.id,
        passed: false,
        fields: [],
        aiCallId: null,
        traceId,
        error: err instanceof Error ? err.message : String(err),
        latencyMs: Date.now() - started,
        costUsd: null,
        model: null,
        output: null,
      };
      results.push(result);
      await options.onCase?.(result);
      continue;
    }
    const output = outcome.ok ? outcome.data : null;
    const fields = Object.entries(c.fields).map(([field, expectation]) =>
      scoreField(field, expectation, outcome.ok ? actualValue(output, field) : undefined),
    );
    const result: CaseResult = {
      id: c.id,
      passed: outcome.ok && fields.every((f) => f.passed),
      fields,
      aiCallId: outcome.aiCallId,
      traceId,
      error: outcome.ok ? null : `${outcome.error.kind}: ${outcome.error.message}`,
      latencyMs: Date.now() - started,
      costUsd: null,
      model: outcome.ok ? outcome.model : null,
      output,
    };
    results.push(result);
    await options.onCase?.(result);
  }
  return results;
}

/** Field accuracy against the thresholds; classification suites also check per class and confusions. */
export function summarize(
  suite: string,
  results: CaseResult[],
  costs: Map<string, number> = new Map(),
): EvalSummary {
  const byField = new Map<string, { critical: boolean; passed: number; total: number }>();
  for (const r of results) {
    for (const f of r.fields) {
      const entry = byField.get(f.field) ?? { critical: f.critical, passed: 0, total: 0 };
      entry.total++;
      if (f.passed) entry.passed++;
      byField.set(f.field, entry);
    }
  }
  const fields = [...byField.entries()].map(([field, e]) => {
    const threshold = e.critical ? CRITICAL_THRESHOLD : OTHER_THRESHOLD;
    const accuracy = e.total ? e.passed / e.total : 1;
    return { field, critical: e.critical, accuracy, threshold, passed: accuracy >= threshold };
  });
  const failures = fields
    .filter((f) => !f.passed)
    .map((f) => `${f.field}: ${Math.round(f.accuracy * 1000) / 10}% < ${f.threshold * 100}%`);

  let classification: EvalSummary['classification'] = null;
  const classificationChecks: string[] = [];
  const pairs = results.flatMap((r) => {
    const f = r.fields.find((x) => x.field === 'classification');
    return f ? [{ expected: String(f.expected), actual: f.actual == null ? null : String(f.actual) }] : [];
  });
  if (pairs.length > 0) {
    classification = confusion(pairs);
    // 10-testing §4.3: ≥ 95 % overall, no class below 85 %, no supplier_invoice ↔ quote_request confusion.
    if (classification.accuracy < 0.95)
      classificationChecks.push(`overall ${Math.round(classification.accuracy * 1000) / 10}% < 95%`);
    for (const c of classification.perClass) {
      if (c.accuracy < 0.85)
        classificationChecks.push(`${c.label} ${Math.round(c.accuracy * 1000) / 10}% < 85%`);
    }
    const crossed =
      (classification.matrix.supplier_invoice?.quote_request ?? 0) +
      (classification.matrix.quote_request?.supplier_invoice ?? 0);
    if (crossed > 0) classificationChecks.push(`${crossed} supplier_invoice ↔ quote_request confusions`);
  }
  const latencies = results.map((r) => r.latencyMs).filter((v): v is number => v !== null);
  const passed = results.filter((r) => r.passed).length;
  return {
    suite,
    cases: results.length,
    passed,
    passRate: results.length ? passed / results.length : 1,
    fields,
    classification,
    classificationChecks,
    costUsd: results.reduce((sum, r) => sum + (costs.get(r.traceId) ?? 0), 0),
    latencyP50Ms: latencies.length ? median(latencies) : null,
    latencyP95Ms: percentile(latencies, 0.95),
    // An empty suite proves nothing: it fails.
    thresholdsPassed:
      results.length > 0 &&
      failures.length === 0 &&
      classificationChecks.length === 0 &&
      results.every((r) => r.error === null),
    failures: [
      ...(results.length === 0 ? ['the suite has no cases'] : []),
      ...failures,
      ...classificationChecks,
      ...results.filter((r) => r.error).map((r) => `${r.id}: ${r.error}`),
    ],
  };
}
