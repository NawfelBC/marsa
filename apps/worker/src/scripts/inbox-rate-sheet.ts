import { newTraceId } from '@marsa/core/trace';
import { approvalsRepo, forTenant, systemContext, tenantsRepo, usersRepo } from '@marsa/db';
import { rateSheetXlsx } from '@marsa/fixtures';
import { describeResult, openInboxSession, type AiMode } from './inbox-run';

// A rate sheet by email, end to end (B281), on the live demo inbox: a guest emails an Excel sheet with a
// lane the demo has no price for (trucks Jebel Ali → Salalah), the Pricing Officer offers "Import this rate
// sheet?", the owner approves it (as on the approval page) and the executor imports it; then another
// guest asks for that lane and the quote is priced from the imported sheet. Live AI by default.
// `pnpm --filter @marsa/worker exec tsx --env-file-if-exists=../../.env src/scripts/inbox-rate-sheet.ts`

const mode: AiMode = process.argv.includes('--offline') ? 'offline' : 'live';
const base = new URL(process.env.DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5432/marsa');
base.pathname = '/marsa_inbox_ratesheet';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const sheet = await rateSheetXlsx({
  sheetName: 'Oman trucking',
  preamble: [
    'Gulfline Overland LLC - trucking tariff',
    'Rates in AED per truck, valid until 31 December 2026',
  ],
  header: ['Origin', 'Destination', 'Truck', 'Rate (AED)', 'Transit days'],
  rows: [
    ['Jebel Ali', 'Salalah', '40ft flatbed', 'AED 5,200', 3],
    ['Jebel Ali', 'Salalah', '40ft curtain-sider', 'AED 5,600', 3],
  ],
});

const session = await openInboxSession({ databaseUrl: base.toString(), ai: mode, capacity: 2 });
let ok = false;
try {
  const sheetEmail = {
    key: 'rate-sheet',
    fromName: 'Hamad Al Balushi',
    fromAddress: 'hamad.balushi@gmail.com',
    subject: 'Our trucking rates to Salalah',
    body: 'Dear team,\n\nPlease find attached our current trucking tariff from Jebel Ali to Salalah.\n\nBest regards,\nHamad Al Balushi\nGulfline Overland LLC',
    attachments: [{ filename: 'Gulfline Overland tariff Nov 2026.xlsx', contentType: XLSX, bytes: sheet }],
  };
  await session.send([sheetEmail]);
  const [offered] = await session.settle([sheetEmail], 300_000);
  process.stdout.write(`${describeResult(offered!)}\n`);
  const href = offered?.card?.result.href ?? '';
  if (offered?.card?.result.label !== 'Import this rate sheet?' || !href.startsWith('/app/approvals/'))
    throw new Error('The rate sheet was not offered for import');

  // The owner approves it, as the approval page does, and the executor imports it.
  const approvalId = href.split('/').pop()!;
  const owner = (await usersRepo.listUsers(session.scope)).find((u) => u.role === 'owner')!;
  const scope = forTenant(session.db, systemContext(session.tenantId, newTraceId()));
  const [rules, tenant] = await Promise.all([tenantsRepo.getRules(scope), tenantsRepo.getTenant(scope)]);
  const decided = await approvalsRepo.approveApproval(scope, {
    id: approvalId,
    user: { id: owner.id, name: owner.name, role: owner.role, approvalLimitMinor: owner.approvalLimitMinor },
    rules,
    now: new Date(),
    timeZone: tenant.timezone,
  });
  if (!decided.ok) throw new Error(`Approval refused: ${decided.message}`);
  await session.worker.boss.send(
    'approval.execute',
    { approvalId, tenantId: session.tenantId, traceId: newTraceId() },
    { priority: 10 },
  );
  let imported = false;
  for (let i = 0; i < 60 && !imported; i++) {
    const a = await approvalsRepo.getApproval(scope, approvalId);
    if (a?.status === 'failed') throw new Error('The import failed');
    if (a?.status === 'executed') {
      imported = true;
      process.stdout.write(`Imported: ${String(a.executionResult?.rates ?? '?')} rates.\n`);
    } else await new Promise((r) => setTimeout(r, 1_000));
  }
  if (!imported) throw new Error('The import was not executed within a minute');

  const request = {
    key: 'after-import',
    fromName: 'Salma Al Harthy',
    fromAddress: 'salma.harthy@outlook.com',
    subject: 'Truck Jebel Ali to Salalah',
    body: 'Hello, please quote 1 x 40ft flatbed from Jebel Ali to Salalah, 20 t of steel bars, loading Sunday. Thanks, Salma',
  };
  await session.send([request]);
  const [priced] = await session.settle([request], 300_000);
  process.stdout.write(`${describeResult(priced!)}\n`);
  ok = priced?.card?.result.label === 'Priced draft ready for review';
} finally {
  await session.stop();
}
process.stdout.write(ok ? 'rate sheet by email: passed\n' : 'rate sheet by email: FAILED\n');
process.exit(ok ? 0 : 1);
