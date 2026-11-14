import { mkdirSync, writeFileSync } from 'node:fs';
import { COVERAGE_GROUPS, coverageEmails } from './coverage-set';
import { describeResult, runInbox, type AiMode, type InboxResult } from './inbox-run';

// The live demo inbox's coverage (B280): forty realistic requests sent as guests to demo@usemarsa.com, the
// real worker with live Gemini, and where each one ended. Target: at least 80% end in a priced draft or
// supplier requests; none ends silently. Writes docs/evals/live-inbox-coverage-<date>.md.
// `pnpm --filter @marsa/worker inbox-coverage [-- --only air-01,fcl-02] [-- --offline]`

const DRAFT = new Set([
  'Priced draft ready for review',
  'Supplier requests drafted for review',
  'Suppliers asked',
]);

function verdict(r: InboxResult): 'draft' | 'visible' | 'silent' {
  if (!r.card) return 'silent';
  if (DRAFT.has(r.card.result.label)) return 'draft';
  return r.card.result.tone === 'working' ? 'silent' : 'visible';
}

const only = process.argv
  .find((a) => a.startsWith('--only='))
  ?.slice(7)
  .split(',');
const mode: AiMode = process.argv.includes('--offline') ? 'offline' : 'live';
const all = await coverageEmails();
const emails = only ? all.filter((e) => only.includes(e.key)) : all;
const base = new URL(process.env.DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5432/marsa');
base.pathname = '/marsa_inbox_coverage';

const results = await runInbox({ databaseUrl: base.toString(), ai: mode, emails, timeoutMs: 420_000 });
for (const r of results) process.stdout.write(`${describeResult(r)}\n`);

const drafts = results.filter((r) => verdict(r) === 'draft').length;
const silent = results.filter((r) => verdict(r) === 'silent');
const share = Math.round((drafts / results.length) * 100);
const date = new Date().toISOString().slice(0, 10);
const rows = results.map((r) => {
  const c = r.card;
  const cell = (t: string) => t.replace(/\|/g, '/').replace(/\n/g, ' ');
  return `| ${r.key} | ${COVERAGE_GROUPS[r.key] ?? ''} | ${cell(r.subject)} | ${c ? cell(c.result.label) : 'Not stored'} | ${c?.result.detail ? cell(c.result.detail) : ''} | ${r.seconds} |`;
});
const report = [
  `# Live demo inbox coverage (${date}, AI ${mode})`,
  '',
  `${results.length} requests sent as guests to demo@usemarsa.com through the real worker (\`pnpm --filter @marsa/worker inbox-coverage\`).`,
  `Priced draft or supplier requests: **${drafts} of ${results.length} (${share}%)**. Ended silently: **${silent.length}**.`,
  '',
  '| Key | Kind | Subject | Ended in | Detail | Seconds |',
  '| --- | --- | --- | --- | --- | --- |',
  ...rows,
  '',
].join('\n');
if (!only) {
  const dir = new URL('../../../../docs/evals/', import.meta.url).pathname;
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}live-inbox-coverage-${date}.md`, report);
}
process.stdout.write(
  `\n${drafts}/${results.length} (${share}%) priced or sent to suppliers; ${silent.length} silent.\n`,
);
process.exit(share >= 80 && silent.length === 0 ? 0 : 1);
