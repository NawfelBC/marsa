import type { CaseResult, EvalSummary } from './runner';

// The markdown report written to docs/evals/<date>-<suite>.md (06 §14).

const pct = (v: number) => `${Math.round(v * 1000) / 10}%`;
const cell = (v: unknown) => (v === undefined ? '—' : JSON.stringify(v)).replace(/\|/g, '\\|');

export function renderReport(input: {
  summary: EvalSummary;
  results: CaseResult[];
  date: string;
  provider: string;
  models: Record<string, string>;
  promptVersion: number;
  runId: string | null;
}): string {
  const { summary: s, results } = input;
  const lines = [
    `# Eval: ${s.suite} v${input.promptVersion} (${input.date})`,
    '',
    `- Provider: ${input.provider}${
      Object.keys(input.models).length
        ? ` (${Object.entries(input.models)
            .map(([t, m]) => `${t}=${m}`)
            .join(', ')})`
        : ''
    }`,
    `- Cases: ${s.cases}, passed ${s.passed} (${pct(s.passRate)})`,
    `- Thresholds: ${s.thresholdsPassed ? 'met' : 'NOT met'}`,
    `- Cost: $${s.costUsd.toFixed(4)} · latency p50 ${s.latencyP50Ms ?? '—'} ms, p95 ${s.latencyP95Ms ?? '—'} ms`,
    input.runId ? `- Run: \`${input.runId}\` (eval_runs)` : '',
    '',
    '## Fields',
    '',
    '| Field | Critical | Accuracy | Threshold | Result |',
    '|---|---|---|---|---|',
    ...s.fields.map(
      (f) =>
        `| ${f.field} | ${f.critical ? 'yes' : 'no'} | ${pct(f.accuracy)} | ${pct(f.threshold)} | ${f.passed ? 'pass' : 'FAIL'} |`,
    ),
  ];
  if (s.classification) {
    lines.push(
      '',
      '## Classification',
      '',
      `Overall accuracy ${pct(s.classification.accuracy)}.`,
      '',
      '| Class | Cases | Correct | Accuracy | Predicted as |',
      '|---|---|---|---|---|',
      ...s.classification.perClass.map(
        (c) =>
          `| ${c.label} | ${c.total} | ${c.correct} | ${pct(c.accuracy)} | ${Object.entries(
            s.classification!.matrix[c.label] ?? {},
          )
            .map(([k, n]) => `${k} ${n}`)
            .join(', ')} |`,
      ),
    );
    if (s.classificationChecks.length) lines.push('', ...s.classificationChecks.map((c) => `- FAIL: ${c}`));
  }
  const failed = results.filter((r) => !r.passed);
  lines.push('', '## Failed cases', '');
  if (failed.length === 0) lines.push('None.');
  for (const r of failed) {
    lines.push(`### ${r.id}`, '');
    if (r.error) lines.push(`Error: ${r.error}`, '');
    lines.push('| Field | Expected | Actual | Score |', '|---|---|---|---|');
    for (const f of r.fields.filter((x) => !x.passed)) {
      lines.push(`| ${f.field} | ${cell(f.expected)} | ${cell(f.actual)} | ${f.score.toFixed(2)} |`);
    }
    lines.push('');
  }
  return `${lines
    .filter((l, i, all) => !(l === '' && all[i - 1] === ''))
    .join('\n')
    .trim()}\n`;
}
