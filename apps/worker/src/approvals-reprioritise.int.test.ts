import { Writable } from 'node:stream';
import { fixedClock } from '@marsa/core/clock';
import type { ApprovalKind, ApprovalPriority } from '@marsa/core/enums';
import { newTraceId } from '@marsa/core/trace';
import { approvalsRepo, asSystem, connect, forTenant, systemContext, type Db } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createLogger } from '@marsa/observability';
import { afterAll, describe, expect, it } from 'vitest';
import { approvalsReprioritiseJob } from './jobs/approvals-housekeeping';

// Priority aging (02 §2.5.1, B90): what was "high" or "normal" when drafted becomes urgent as it waits.

const url = process.env.TEST_DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5433/marsa_test';
const db: Db = connect(url, { max: 3 });
afterAll(() => db.close());
const log = createLogger({
  service: 'test',
  env: 'test',
  level: 'error',
  destination: new Writable({ write: (_c, _e, d) => d() }),
});
// Tuesday 27 October 2026, 12:00 in Dubai.
const now = new Date('2026-10-27T08:00:00Z');
const HOUR = 3_600_000;

async function tenant() {
  const suffix = newTraceId().slice(-8).toLowerCase();
  const [t] = await rawDb(db)
    .insert(schema.tenants)
    .values({ name: `Aging ${suffix}`, slug: `aging-${suffix}`, refPrefix: 'AGE' })
    .returning({ id: schema.tenants.id });
  await rawDb(db)
    .insert(schema.tenantCrew)
    .values({ tenantId: t!.id, roleKey: 'pricing_officer', enabled: true, mode: 'normal' });
  return { id: t!.id, scope: forTenant(db, systemContext(t!.id, newTraceId())) };
}

type T = Awaited<ReturnType<typeof tenant>>;

async function approval(
  t: T,
  kind: ApprovalKind,
  priority: ApprovalPriority,
  createdAt: Date,
  payload: Record<string, unknown> = {},
) {
  const [row] = await rawDb(db)
    .insert(schema.approvals)
    .values({
      tenantId: t.id,
      crewRoleKey: kind === 'send_quote' ? 'pricing_officer' : 'shipment_controller',
      kind,
      title: `${kind} ${priority}`,
      priority,
      payload,
      originalPayload: payload,
      idempotencyKey: newTraceId(),
      traceId: newTraceId(),
      createdAt,
    })
    .returning({ id: schema.approvals.id });
  return row!.id;
}

async function requirement(t: T, dueAt: Date, stage: 'booked' | 'cancelled' = 'booked') {
  const [s] = await rawDb(db)
    .insert(schema.shipments)
    .values({ tenantId: t.id, ref: `AGE-${newTraceId().slice(-6)}`, mode: 'air', direction: 'export', stage })
    .returning({ id: schema.shipments.id });
  const [r] = await rawDb(db)
    .insert(schema.documentRequirements)
    .values({
      tenantId: t.id,
      shipmentId: s!.id,
      docType: 'commercial_invoice',
      label: 'Commercial invoice',
      requiredForStage: 'booked',
      dueAt,
    })
    .returning({ id: schema.documentRequirements.id });
  return r!.id;
}

const priorityOf = async (t: T, id: string) => (await approvalsRepo.getApproval(t.scope, id))!.priority;

describe('approvals.reprioritise', () => {
  it('a quote waiting two business hours and a chase now within 48 hours become urgent', async () => {
    const t = await tenant();
    // 07:30 and 11:30 Dubai: 270 and 30 business minutes before noon.
    const oldQuote = await approval(t, 'send_quote', 'high', new Date('2026-10-27T03:30:00Z'));
    const newQuote = await approval(t, 'send_quote', 'high', new Date('2026-10-27T07:30:00Z'));
    const near = await approval(t, 'send_chase', 'normal', now, {
      requirementId: await requirement(t, new Date(now.getTime() + 120 * HOUR)),
      alsoRequirementIds: [await requirement(t, new Date(now.getTime() + 24 * HOUR))],
    });
    const far = await approval(t, 'send_chase', 'normal', now, {
      requirementId: await requirement(t, new Date(now.getTime() + 120 * HOUR)),
    });
    const cancelled = await approval(t, 'send_chase', 'normal', now, {
      requirementId: await requirement(t, new Date(now.getTime() + 2 * HOUR), 'cancelled'),
    });

    await approvalsReprioritiseJob({ db, system: () => asSystem(db), clock: fixedClock(now), log })();

    expect(await priorityOf(t, oldQuote)).toBe('urgent');
    expect(await priorityOf(t, newQuote)).toBe('high');
    expect(await priorityOf(t, near)).toBe('urgent');
    expect(await priorityOf(t, far)).toBe('normal');
    expect(await priorityOf(t, cancelled)).toBe('normal');
  });

  it('the weekend does not count towards a quote request’s age', async () => {
    const t = await tenant();
    // Friday 17:30 Dubai to Monday 07:30: 90 business minutes on Friday and 30 on Monday, not more than 120.
    const quote = await approval(t, 'send_quote', 'high', new Date('2026-10-23T13:30:00Z'));
    const monday = new Date('2026-10-26T03:30:00Z');
    await approvalsReprioritiseJob({ db, system: () => asSystem(db), clock: fixedClock(monday), log })();
    expect(await priorityOf(t, quote)).toBe('high');
  });
});
