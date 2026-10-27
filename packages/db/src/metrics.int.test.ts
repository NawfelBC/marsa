import { localDay } from '@marsa/core/metrics';
import { zonedTime } from '@marsa/core/time';
import { newTraceId } from '@marsa/core/trace';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { createTestTenant, testDb } from '../test/factories';
import * as metrics from './metrics';
import { shipmentViewsRepo } from './repos';
import { unwrap } from './scope';
import { approvals, auditLog, checks, documentRequirements, quotes, shipments } from './schema';

// Each metric against hand-made rows (02 §2.4 acceptance: empty period, only rejected approvals,
// time-zone boundary), and documents complete against a direct SQL computation (02 §2.6).

const db = testDb();
afterAll(() => db.close());
const TZ = 'Asia/Dubai';
const at = (date: string, time: string) => zonedTime(date, time, TZ);
const day = { start: at('2026-10-27', '00:00'), end: at('2026-10-28', '00:00') };

async function approval(
  tenantId: string,
  status: 'executed' | 'rejected' | 'pending',
  decidedAt: Date | null,
  edited = false,
) {
  await unwrap(db).insert(approvals).values({
    tenantId,
    crewRoleKey: 'pricing_officer',
    kind: 'send_quote',
    title: 't',
    status,
    payload: {},
    originalPayload: {},
    idempotencyKey: newTraceId(),
    traceId: newTraceId(),
    decidedAt,
    edited,
  });
}

describe('metrics (02 §2.4)', () => {
  it('an empty period gives zero tasks and no percentage', async () => {
    const t = await createTestTenant(db);
    expect(await metrics.tasksHandled(t.scope, day)).toBe(0);
    expect(await metrics.approvedWithoutEdits(t.scope, day)).toEqual({
      unedited: 0,
      decided: 0,
      percent: null,
    });
    expect(await metrics.quoteRequestStats(t.scope, day)).toEqual({
      requests: 0,
      medianFirstReplySeconds: null,
      answeredWithin30: 0,
    });
    expect(await metrics.checkedStats(t.scope, day)).toEqual({
      documents: 0,
      invoices: 0,
      mismatches: 0,
      moneyFlaggedMinor: 0,
      moneyFlaggedInvoices: 0,
      vatAtRiskMinor: 0,
    });
    expect(await metrics.latestCrewActivity(t.scope)).toEqual([]);
  });

  it('only rejected approvals give 0 % approved without edits; edits and pending ones are handled', async () => {
    const t = await createTestTenant(db);
    await approval(t.id, 'rejected', at('2026-10-27', '09:00'));
    await approval(t.id, 'rejected', at('2026-10-27', '10:00'));
    expect(await metrics.approvedWithoutEdits(t.scope, day)).toEqual({ unedited: 0, decided: 2, percent: 0 });
    await approval(t.id, 'executed', at('2026-10-27', '11:00'));
    await approval(t.id, 'executed', at('2026-10-27', '12:00'), true);
    await approval(t.id, 'pending', null);
    expect(await metrics.approvedWithoutEdits(t.scope, day)).toEqual({
      unedited: 1,
      decided: 4,
      percent: 25,
    });
  });

  it('counts tasks by the local day, across the UTC midnight boundary', async () => {
    const t = await createTestTenant(db);
    const task = (createdAt: Date, action = 'message.processed') =>
      unwrap(db).insert(auditLog).values({
        tenantId: t.id,
        actorType: 'crew',
        actorRoleKey: 'operations_coordinator',
        action,
        summary: 's',
        traceId: newTraceId(),
        createdAt,
      });
    // 23:59 on the 26th and 00:01 on the 27th Dubai time are both on 26 Oct in UTC.
    await task(at('2026-10-26', '23:59'));
    await task(at('2026-10-27', '00:01'));
    await task(at('2026-10-27', '09:00'), 'activity.summary');
    const period = localDay(at('2026-10-27', '12:00'), TZ);
    expect(await metrics.tasksHandled(t.scope, period)).toBe(1);
    expect((await metrics.tasksByCrew(t.scope, period)).get('operations_coordinator')).toBe(1);
    // Only that one task counts, at its minutes from the table; actions without minutes add nothing.
    expect(await metrics.hoursSaved(t.scope, period, { 'message.processed': 90 })).toBe(2);
    expect(await metrics.hoursSaved(t.scope, period, {})).toBe(0);
  });

  it('quote requests: requests received, the median of sent replies, and replies within 30 minutes', async () => {
    const t = await createTestTenant(db);
    const quote = (n: number, created: Date, firstReplySeconds: number | null, whatsapp = false) =>
      unwrap(db)
        .insert(quotes)
        .values({
          tenantId: t.id,
          number: `Q-${n}`,
          sourceChannel: whatsapp ? 'whatsapp' : 'email',
          status: firstReplySeconds === null ? 'pending_approval' : 'sent',
          createdAt: created,
          sentAt: firstReplySeconds === null ? null : new Date(created.getTime() + firstReplySeconds * 1000),
          firstReplySeconds,
        });
    await quote(1, at('2026-10-27', '08:00'), 600, true);
    await quote(2, at('2026-10-27', '08:10'), 1200, true);
    await quote(3, at('2026-10-27', '08:20'), 2400, true);
    await quote(4, at('2026-10-27', '08:30'), null, true);
    // Created by hand (no request message, not WhatsApp): not a request.
    await quote(5, at('2026-10-27', '08:40'), 60);
    expect(await metrics.quoteRequestStats(t.scope, day)).toEqual({
      requests: 4,
      medianFirstReplySeconds: 1200,
      answeredWithin30: 2,
    });
  });

  it('quotes followed up: only quotes that went two business days without an answer count', async () => {
    const t = await createTestTenant(db);
    const quote = (n: number, sent: Date, outcome: Date | null, followupCount = 0) =>
      unwrap(db)
        .insert(quotes)
        .values({
          tenantId: t.id,
          number: `Q-${n}`,
          sourceChannel: 'email',
          status: outcome ? 'won' : 'sent',
          sentAt: sent,
          outcomeAt: outcome,
          followupCount,
        });
    // Weeks 43 and 44 (Mon 19 Oct – Sun 1 Nov 2026).
    const weeks = { start: at('2026-10-19', '00:00'), end: at('2026-11-02', '00:00') };
    // Friday → Monday is one business day: never due a follow-up, though three calendar days.
    await quote(2, at('2026-10-23', '10:00'), at('2026-10-26', '11:00'));
    // Won on the second business day: answered in time.
    await quote(3, at('2026-10-19', '10:00'), at('2026-10-21', '16:00'));
    // Three business days without an answer: due, one followed up, one not.
    await quote(4, at('2026-10-20', '10:00'), at('2026-10-23', '10:00'), 1);
    await quote(5, at('2026-10-20', '11:00'), null);
    // Sent on the last Friday, still open: no business day has passed by the end of the period.
    await quote(6, at('2026-10-30', '10:00'), null);
    const r = await metrics.reportFigures(t.scope, weeks, {
      timeZone: TZ,
      minutesPerTask: {},
      followUp: {
        afterBusinessDays: 2,
        calendar: { timeZone: TZ, workingDays: ['mon', 'tue', 'wed', 'thu', 'fri'], publicHolidays: [] },
      },
    });
    expect(r.measures.followedUpPercent).toBe(50);
  });

  it('keeps money flagged (totals, duplicates, overcharges) apart from VAT at risk, open checks only', async () => {
    const t = await createTestTenant(db);
    const check = (
      kind: 'invoice_arithmetic' | 'invoice_duplicate' | 'invoice_trn',
      details: Record<string, number>,
      status: 'open' | 'resolved' = 'open',
    ) =>
      unwrap(db)
        .insert(checks)
        .values({
          tenantId: t.id,
          kind,
          subjectType: 'supplier_invoice',
          subjectId: crypto.randomUUID(),
          result: 'fail',
          severity: 'warn',
          status,
          message: 'm',
          details,
          createdAt: at('2026-10-27', '09:00'),
        });
    await check('invoice_arithmetic', { amountAtStakeMinor: 215_000 });
    await check('invoice_duplicate', { amountAtStakeMinor: 97_000 });
    await check('invoice_duplicate', { amountAtStakeMinor: 50_000 }, 'resolved');
    await check('invoice_trn', { vatAtRiskMinor: 23_000 });
    const stats = await metrics.checkedStats(t.scope, day);
    expect(stats).toMatchObject({
      moneyFlaggedMinor: 312_000,
      moneyFlaggedInvoices: 2,
      vatAtRiskMinor: 23_000,
    });
    // Looking back on the day (the brief, B56): the duplicate closed since still counts.
    expect(await metrics.checkedStats(t.scope, day, { flagged: 'any' })).toMatchObject({
      moneyFlaggedMinor: 362_000,
      moneyFlaggedInvoices: 3,
    });
  });
});

describe('documents complete (02 §2.6)', () => {
  it('matches a direct SQL computation over active shipments, ignoring waived and closed', async () => {
    const t = await createTestTenant(db);
    const ship = async (
      ref: string,
      stage: 'in_transit' | 'closed',
      statuses: Array<'missing' | 'received' | 'verified' | 'waived'>,
    ) => {
      const [row] = await unwrap(db)
        .insert(shipments)
        .values({ tenantId: t.id, ref, mode: 'air', direction: 'import', stage })
        .returning({ id: shipments.id });
      for (const [i, status] of statuses.entries()) {
        await unwrap(db)
          .insert(documentRequirements)
          .values({
            tenantId: t.id,
            shipmentId: row!.id,
            docType: 'packing_list',
            label: `L${i}`,
            requiredForStage: 'customs',
            status,
          });
      }
    };
    await ship('T-1', 'in_transit', ['received', 'verified', 'missing', 'waived']);
    await ship('T-2', 'in_transit', ['missing', 'received']);
    await ship('T-3', 'closed', ['missing', 'missing', 'missing']);
    const k = await shipmentViewsRepo.kpis(t.scope, { now: at('2026-10-27', '09:46'), timeZone: TZ });
    const [direct] = await unwrap(db)
      .execute(
        sql`select round(100.0 * count(*) filter (where r.status in ('received','verified')) / count(*) filter (where r.status <> 'waived')) as pct
            from document_requirements r join shipments s on s.id = r.shipment_id
            where r.tenant_id = ${t.id} and s.stage not in ('closed','cancelled')`,
      )
      .then((r) => r.rows as Array<{ pct: string }>);
    expect(k.documentsCompletePercent).toBe(Number(direct!.pct));
    expect(k.documentsCompletePercent).toBe(60);
    expect(k.active).toBe(2);
  });
});
