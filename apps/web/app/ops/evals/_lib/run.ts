// An eval run's stored summary and its failed fields (07 §4.10), shared by Evals and the run's report.

export type FieldSummary = {
  field: string;
  critical: boolean;
  accuracy: number;
  threshold: number;
  passed: boolean;
};

export type RunSummary = {
  passRate?: number;
  cases?: number;
  passed?: number;
  costUsd?: number;
  latencyP50Ms?: number | null;
  latencyP95Ms?: number | null;
  thresholdsPassed?: boolean;
  failures?: string[];
  fields?: FieldSummary[];
};

type FieldResult = { passed?: boolean; expected?: unknown; actual?: unknown; critical?: boolean };

export interface FailedField {
  key: string;
  caseId: string;
  field: string;
  expected: string;
  actual: string;
  aiCallId: string | null;
}

export const summaryOf = (value: unknown): RunSummary =>
  value && typeof value === 'object' ? (value as RunSummary) : {};

export const show = (v: unknown) => (v === undefined ? '—' : typeof v === 'string' ? v : JSON.stringify(v));

/** "98.4%". */
export const pct = (v: number) => `${Math.round(v * 1000) / 10}%`;

/** Every field a failed case got wrong, expected against what the model returned. */
export function failedFields(
  results: Array<{ caseId: string; passed: boolean; fieldResults: unknown; aiCallId: string | null }>,
): FailedField[] {
  return results
    .filter((r) => !r.passed)
    .flatMap((r) =>
      Object.entries((r.fieldResults ?? {}) as Record<string, FieldResult>)
        .filter(([, f]) => f.passed === false)
        .map(([field, f]) => ({
          key: `${r.caseId}-${field}`,
          caseId: r.caseId,
          field,
          expected: show(f.expected),
          actual: show(f.actual),
          aiCallId: r.aiCallId,
        })),
    );
}
