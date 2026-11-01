import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestTenant, createTestUser, testDb, type TestTenant } from '../test/factories';
import { approvalExpiryRepo, approvalsRepo as repo } from './repos';
import { asSystem, forTenant, systemContext, unwrap } from './scope';
import {
  approvals,
  auditLog,
  checks,
  memoryItems,
  quotes,
  shipments,
  supplierInvoices,
  tenantCrew,
  tenants,
} from './schema';

// The approvals engine (02 §2.5.3 acceptance criteria): idempotent creation, limits, edits, concurrency,
// expiry, draft-only mode, the subject lock, rejection reasons and executor claims.

const db = testDb();
afterAll(() => db.close());
const TZ = 'Asia/Dubai';
const now = new Date();
let t: TestTenant;
let staff: repo.ApprovingUser;
let manager: repo.ApprovingUser;
let quoteId: string;

const email = (body = 'Dear Hassan, please find our offer for 3 pallets DXB to FRA.') => ({
  channel: 'email' as const,
  to: [{ email: 'hassan@almajidtrading.ae', name: 'Hassan Al Majid' }],
  subject: 'Your quote Q-9001',
  body,
});

async function quoteApproval(amountMinor: number, key = `send_quote:${newTraceId()}`) {
  return repo.createApproval(
    t.scope,
    {
      crewRoleKey: 'pricing_officer',
      kind: 'send_quote',
      title: 'Send quote Q-9001 to Al Majid Trading',
      payload: { quoteId, message: email() },
      subjectType: 'quote',
      subjectId: quoteId,
      amountMinor,
      currency: 'AED',
      idempotencyKey: key,
    },
    { rules: DEFAULT_RULES, now },
  );
}

beforeAll(async () => {
  t = await createTestTenant(db);
  const s = await createTestUser(db, t.id, { role: 'staff', name: 'Sara Staff' });
  const m = await createTestUser(db, t.id, { role: 'manager', name: 'Reema Manager' });
  staff = { id: s.id, name: s.name, role: 'staff', approvalLimitMinor: null };
  manager = { id: m.id, name: m.name, role: 'manager', approvalLimitMinor: null };
  const [q] = await unwrap(db)
    .insert(quotes)
    .values({ tenantId: t.id, number: `Q-${newTraceId().slice(-5)}`, sourceChannel: 'email' })
    .returning({ id: quotes.id });
  quoteId = q!.id;
  await unwrap(db)
    .insert(tenantCrew)
    .values({ tenantId: t.id, roleKey: 'pricing_officer', enabled: true, mode: 'normal' })
    .onConflictDoNothing();
});

const decide = (id: string, user: repo.ApprovingUser, editedPayload?: unknown, checksConfirmed?: boolean) =>
  repo.approveApproval(t.scope, {
    id,
    user,
    rules: DEFAULT_RULES,
    now,
    timeZone: TZ,
    editedPayload,
    checksConfirmed,
  });
const retry = (id: string, user: repo.ApprovingUser) =>
  repo.retryFailed(t.scope, { id, user, rules: DEFAULT_RULES, now, timeZone: TZ });

describe('createApproval', () => {
  it('derives the required role, department, priority and expiry, and writes a feed entry', async () => {
    const { id, created } = await quoteApproval(6_000_000);
    expect(created).toBe(true);
    const a = await repo.getApproval(t.scope, id);
    expect(a).toMatchObject({
      requiredRole: 'manager',
      assignedDepartment: 'sales',
      priority: 'high',
      status: 'pending',
      edited: false,
    });
    expect(a!.expiresAt!.getTime() - now.getTime()).toBe(72 * 3_600_000);
    expect(typeof a!.evidence.subjectVersion).toBe('string');
    const [audit] = await unwrap(db)
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.subjectId, id), eq(auditLog.action, 'approval.created')));
    expect(audit).toMatchObject({
      feed: true,
      summary: 'Pricing Officer drafted “Send quote Q-9001 to Al Majid Trading”',
    });
  });

  it('is idempotent on the natural key while the approval is live', async () => {
    const key = `send_quote:${newTraceId()}`;
    const first = await quoteApproval(1000, key);
    const second = await quoteApproval(1000, key);
    expect(second).toEqual({ id: first.id, created: false });
  });

  it('keeps the key after the approval sent (a webhook delivered twice), frees it after a rejection', async () => {
    const key = `send_quote:${newTraceId()}`;
    const first = await quoteApproval(1000, key);
    await decide(first.id, staff);
    await repo.claimForExecution(t.scope, first.id, now);
    await repo.markExecuted(t.scope, first.id, { sent: 1 }, now, 'Sent');
    expect(await quoteApproval(1000, key)).toEqual({ id: first.id, created: false });

    const key2 = `send_quote:${newTraceId()}`;
    const rejected = await quoteApproval(1000, key2);
    await repo.rejectApproval(t.scope, {
      id: rejected.id,
      user: staff,
      reason: 'not_needed',
      note: null,
      rules: DEFAULT_RULES,
      now,
      timeZone: TZ,
    });
    expect(await quoteApproval(1000, key2)).toMatchObject({ created: true });
  });

  it('creates one approval when the same draft arrives twice at once', async () => {
    const key = `send_quote:${newTraceId()}`;
    const results = await Promise.all([quoteApproval(1000, key), quoteApproval(1000, key)]);
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(results[0]!.id).toBe(results[1]!.id);
  });

  it('throws on a payload that does not match its kind', async () => {
    await expect(
      repo.createApproval(
        t.scope,
        {
          crewRoleKey: 'pricing_officer',
          kind: 'send_quote',
          title: 'x',
          payload: { quoteId },
          idempotencyKey: newTraceId(),
        },
        { rules: DEFAULT_RULES, now },
      ),
    ).rejects.toThrow(/Invalid send_quote payload/);
  });
});

describe('approveApproval', () => {
  it('enforces the limit on the server: staff cannot approve a manager-level quote', async () => {
    const { id } = await quoteApproval(6_000_000);
    const r = await decide(id, staff);
    expect(r).toMatchObject({ ok: false, code: 'not_allowed' });
    expect((await repo.getApproval(t.scope, id))!.status).toBe('pending');
    expect(await decide(id, manager)).toMatchObject({ ok: true, status: 'approved', repeat: false });
  });

  it('a double-click by the same user is a no-op success; another user sees who approved', async () => {
    const { id } = await quoteApproval(1000);
    expect(await decide(id, staff)).toMatchObject({ ok: true, repeat: false });
    expect(await decide(id, staff)).toMatchObject({ ok: true, repeat: true });
    const other = await decide(id, manager);
    expect(other).toMatchObject({ ok: false, code: 'decided' });
    if (!other.ok) expect(other.message).toMatch(/^Already approved by Sara Staff at \d\d:\d\d\.$/);
  });

  it('two parallel approvals lead to exactly one decision', async () => {
    const { id } = await quoteApproval(1000);
    const results = await Promise.all([decide(id, staff), decide(id, manager)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const audits = await unwrap(db)
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.subjectId, id), eq(auditLog.action, 'approval.approved')));
    expect(audits).toHaveLength(1);
  });

  it('validates an edited draft, keeps the original and returns the diff', async () => {
    const { id } = await quoteApproval(1000);
    const bad = await decide(id, staff, { quoteId, message: { ...email(), body: ' ' } });
    expect(bad).toMatchObject({ ok: false, code: 'invalid' });
    const edited = { quoteId, message: email('Dear Hassan, our best offer is attached.') };
    const r = await decide(id, staff, edited);
    expect(r).toMatchObject({ ok: true, status: 'approved' });
    if (r.ok) expect(r.diff.map((d) => d.path)).toEqual(['message.body']);
    const a = await repo.getApproval(t.scope, id);
    expect(a!.edited).toBe(true);
    expect((a!.originalPayload.message as { body: string }).body).toBe(email().body);
    expect((a!.payload.message as { body: string }).body).toBe('Dear Hassan, our best offer is attached.');
    // The edit becomes an active example for the prompt that drafted it (02 §4.1, D20).
    const [memory] = await unwrap(db).select().from(memoryItems).where(eq(memoryItems.sourceApprovalId, id));
    expect(memory).toMatchObject({
      kind: 'example',
      active: true,
      crewRoleKey: 'pricing_officer',
      promptKey: 'approval.send_quote',
    });
    expect((memory!.after as { message: { body: string } }).message.body).toBe(
      'Dear Hassan, our best offer is attached.',
    );
  });

  it('an edit can never lift the margin floor or change what is sent', async () => {
    const { id } = await repo.createApproval(
      t.scope,
      {
        crewRoleKey: 'pricing_officer',
        kind: 'send_quote',
        title: 'Below the floor',
        payload: { quoteId, belowMarginFloor: true, message: email() },
        amountMinor: 1000,
        idempotencyKey: newTraceId(),
      },
      { rules: DEFAULT_RULES, now },
    );
    const otherQuote = '0b6f2a1e-4c3d-4e5f-9a8b-7c6d5e4f3a2b';
    expect(
      await decide(id, staff, { quoteId: otherQuote, belowMarginFloor: false, message: email('Edited') }),
    ).toMatchObject({ ok: false, code: 'not_allowed' });
    const r = await decide(id, manager, {
      quoteId: otherQuote,
      belowMarginFloor: false,
      message: email('Edited'),
    });
    expect(r).toMatchObject({ ok: true });
    const a = await repo.getApproval(t.scope, id);
    expect(a!.payload).toMatchObject({ quoteId, belowMarginFloor: true, message: { body: 'Edited' } });
  });

  it('asks "Approve anyway?" while the quote has an open failed check', async () => {
    const [q] = await unwrap(db)
      .insert(quotes)
      .values({ tenantId: t.id, number: `Q-${newTraceId().slice(-5)}`, sourceChannel: 'email' })
      .returning({ id: quotes.id });
    await unwrap(db).insert(checks).values({
      tenantId: t.id,
      kind: 'margin_floor',
      subjectType: 'quote',
      subjectId: q!.id,
      result: 'fail',
      severity: 'warn',
      message: 'Below the 10% minimum margin',
    });
    const { id } = await repo.createApproval(
      t.scope,
      {
        crewRoleKey: 'pricing_officer',
        kind: 'send_quote',
        title: 'Thin margin',
        payload: { quoteId: q!.id, message: email() },
        amountMinor: 1000,
        idempotencyKey: newTraceId(),
      },
      { rules: DEFAULT_RULES, now },
    );
    expect(await decide(id, staff)).toMatchObject({
      ok: false,
      code: 'confirm_checks',
      message: 'Below the 10% minimum margin. Approve anyway?',
    });
    expect(await decide(id, staff, undefined, true)).toMatchObject({ ok: true, status: 'approved' });
  });

  it('a quote below the margin floor asks "Approve anyway?" as the Pricing Officer writes it (warn)', async () => {
    const [q] = await unwrap(db)
      .insert(quotes)
      .values({ tenantId: t.id, number: `Q-${newTraceId().slice(-5)}`, sourceChannel: 'email' })
      .returning({ id: quotes.id });
    // core quoteChecks stores the floor as a warning, not a fail: it still needs the confirmation.
    await unwrap(db).insert(checks).values({
      tenantId: t.id,
      kind: 'margin_floor',
      subjectType: 'quote',
      subjectId: q!.id,
      result: 'warn',
      severity: 'warn',
      message: 'Margin below the 10% floor on option B',
    });
    const { id } = await repo.createApproval(
      t.scope,
      {
        crewRoleKey: 'pricing_officer',
        kind: 'send_quote',
        title: 'Thin margin',
        payload: { quoteId: q!.id, message: email() },
        amountMinor: 1000,
        idempotencyKey: newTraceId(),
      },
      { rules: DEFAULT_RULES, now },
    );
    expect(await decide(id, staff)).toMatchObject({ ok: false, code: 'confirm_checks' });
    expect(await decide(id, staff, undefined, true)).toMatchObject({ ok: true, status: 'approved' });
  });

  it('refuses an expired approval', async () => {
    const { id } = await quoteApproval(1000);
    await unwrap(db)
      .update(approvals)
      .set({ expiresAt: new Date(now.getTime() - 1000) })
      .where(eq(approvals.id, id));
    expect(await decide(id, staff)).toMatchObject({ ok: false, code: 'expired' });
  });

  it('stops an approval whose subject changed after drafting', async () => {
    const { id } = await quoteApproval(1000);
    await unwrap(db)
      .update(quotes)
      .set({ updatedAt: new Date(now.getTime() + 60_000) })
      .where(eq(quotes.id, quoteId));
    expect(await decide(id, staff)).toMatchObject({
      ok: false,
      code: 'changed',
      message: 'This changed since it was drafted. Refresh to see the new version.',
    });
  });

  it('a shipment changing after the draft does not stop a chase about it (final review, B90)', async () => {
    const [sh] = await unwrap(db)
      .insert(shipments)
      .values({ tenantId: t.id, ref: `KCS-${newTraceId().slice(-5)}`, mode: 'sea_fcl', direction: 'import' })
      .returning({ id: shipments.id });
    const { id } = await repo.createApproval(
      t.scope,
      {
        crewRoleKey: 'shipment_controller',
        kind: 'send_chase',
        title: 'Chase: commercial invoice missing',
        payload: { message: email(), requirementId: crypto.randomUUID() },
        subjectType: 'shipment',
        subjectId: sh!.id,
        idempotencyKey: `send_chase:${newTraceId()}`,
      },
      { rules: DEFAULT_RULES, now },
    );
    // The same scan raises the shipment's flag right after drafting.
    await unwrap(db)
      .update(shipments)
      .set({ statusFlag: 'blocked', updatedAt: new Date(now.getTime() + 60_000) })
      .where(eq(shipments.id, sh!.id));
    expect(await decide(id, staff)).toMatchObject({ ok: true, status: 'approved' });
  });

  it('refuses a quote whose rates expired while it waited', async () => {
    const [q] = await unwrap(db)
      .insert(quotes)
      .values({
        tenantId: t.id,
        number: `Q-${newTraceId().slice(-5)}`,
        sourceChannel: 'email',
        validUntil: '2020-01-31',
      })
      .returning({ id: quotes.id });
    const { id } = await repo.createApproval(
      t.scope,
      {
        crewRoleKey: 'pricing_officer',
        kind: 'send_quote',
        title: 'Stale quote',
        payload: { quoteId: q!.id, message: email() },
        subjectType: 'quote',
        subjectId: q!.id,
        amountMinor: 1000,
        idempotencyKey: newTraceId(),
      },
      { rules: DEFAULT_RULES, now },
    );
    expect(await decide(id, staff)).toMatchObject({
      ok: false,
      code: 'rates_expired',
      message: 'Rates expired on 31 Jan. Re-price?',
    });
  });

  it('a draft-only crew member makes the decision "copied"', async () => {
    const other = await createTestTenant(db);
    await unwrap(db)
      .insert(tenantCrew)
      .values({ tenantId: other.id, roleKey: 'operations_coordinator', enabled: true, mode: 'draft_only' })
      .onConflictDoUpdate({ target: [tenantCrew.tenantId, tenantCrew.roleKey], set: { mode: 'draft_only' } });
    const { id } = await repo.createApproval(
      other.scope,
      {
        crewRoleKey: 'operations_coordinator',
        kind: 'send_email',
        title: 'Reply to Bluewave',
        payload: { message: email() },
        idempotencyKey: newTraceId(),
      },
      { rules: DEFAULT_RULES, now },
    );
    const owner = { id: other.owner.id, name: 'Owner', role: 'owner' as const, approvalLimitMinor: null };
    expect(
      await repo.approveApproval(other.scope, { id, user: owner, rules: DEFAULT_RULES, now, timeZone: TZ }),
    ).toMatchObject({ ok: true, status: 'copied' });
    expect(await repo.claimForExecution(other.scope, id, now)).toBeNull();
  });
});

describe('how a draft reads (02 §2.2)', () => {
  it('the person approving signs it (signatureByUser), and that is not counted as their edit', async () => {
    const [tenant] = await unwrap(db)
      .select({ name: tenants.name })
      .from(tenants)
      .where(eq(tenants.id, t.id));
    const { id } = await repo.createApproval(
      t.scope,
      {
        crewRoleKey: 'pricing_officer',
        kind: 'send_email',
        title: 'Reply to Al Majid',
        payload: {
          message: email(`Dear Hassan,\n\nThank you.\n\nBest regards,\nSara Staff\n${tenant!.name}`),
        },
        idempotencyKey: newTraceId(),
      },
      { rules: DEFAULT_RULES, now },
    );
    expect(await decide(id, manager)).toMatchObject({ ok: true, diff: [] });
    const a = await repo.getApproval(t.scope, id);
    expect((a!.payload.message as { body: string }).body).toMatch(
      new RegExp(`Reema Manager\\n${tenant!.name}$`),
    );
    expect(a!.edited).toBe(false);
  });

  it('Arabic messages carry the tenant’s Arabic-Indic digits when it prefers them', async () => {
    const rules = {
      ...DEFAULT_RULES,
      display: { ...DEFAULT_RULES.display, digits: 'arabic_indic' as const },
    };
    const { id } = await repo.createApproval(
      t.scope,
      {
        crewRoleKey: 'pricing_officer',
        kind: 'send_email',
        title: 'رد على المجد',
        payload: { message: { ...email('السعر 5,816 درهم للشحنة KCS-10318'), language: 'ar' } },
        idempotencyKey: newTraceId(),
      },
      { rules, now },
    );
    const a = await repo.getApproval(t.scope, id);
    expect((a!.payload.message as { body: string }).body).toBe('السعر ٥٬٨١٦ درهم للشحنة KCS-10318');
  });
});

describe('policy approvals (02 §2.5.3)', () => {
  async function chase(scope: TestTenant['scope'], policy: 'autoSendRoutineChases' | null) {
    return repo.createApproval(
      scope,
      {
        crewRoleKey: 'shipment_controller',
        kind: 'send_email',
        title: 'Chase: packing list missing',
        payload: { message: email('Dear Hassan, could you send the packing list?') },
        idempotencyKey: newTraceId(),
        policy,
      },
      { rules: DEFAULT_RULES, now },
    );
  }
  const crewMode = (tenantId: string, mode: 'normal' | 'draft_only') =>
    unwrap(db)
      .insert(tenantCrew)
      .values({ tenantId, roleKey: 'shipment_controller', enabled: true, mode })
      .onConflictDoUpdate({ target: [tenantCrew.tenantId, tenantCrew.roleKey], set: { mode } });

  it('a draft a policy covers is born approved by nobody, noted "policy:<name>", and the executor can claim it', async () => {
    const other = await createTestTenant(db);
    await crewMode(other.id, 'normal');
    // The crew drafts as the system: the audit shows a policy decision, not a person's.
    const crew = forTenant(db, systemContext(other.id, newTraceId(), 'shipment_controller'));
    const { id, byPolicy } = await chase(crew, 'autoSendRoutineChases');
    expect(byPolicy).toBe('autoSendRoutineChases');
    expect(await repo.getApproval(other.scope, id)).toMatchObject({
      status: 'approved',
      decidedBy: null,
      decisionNote: 'policy:autoSendRoutineChases',
    });
    const audits = await unwrap(db)
      .select({ action: auditLog.action, actorType: auditLog.actorType })
      .from(auditLog)
      .where(and(eq(auditLog.tenantId, other.id), eq(auditLog.subjectId, id)));
    expect(audits).toContainEqual({ action: 'approval.approved', actorType: 'system' });
    expect(
      (await repo.policyHistory(other.scope, new Date(now.getTime() - 60_000))).map((a) => a.id),
    ).toEqual([id]);
    expect(await repo.claimForExecution(other.scope, id, now)).not.toBeNull();
  });

  it('a crew member in draft-only mode never sends: the policy is ignored and a person decides', async () => {
    const other = await createTestTenant(db);
    await crewMode(other.id, 'draft_only');
    const { id, byPolicy } = await chase(other.scope, 'autoSendRoutineChases');
    expect(byPolicy).toBeNull();
    expect(await repo.getApproval(other.scope, id)).toMatchObject({ status: 'pending', decisionNote: null });
    expect(await repo.policyHistory(other.scope, new Date(now.getTime() - 60_000))).toEqual([]);
  });
});

describe('draft-only and internal decisions (B52)', () => {
  it('a link approval still applies in draft-only mode: nothing leaves the building', async () => {
    const other = await createTestTenant(db);
    await unwrap(db)
      .insert(tenantCrew)
      .values({ tenantId: other.id, roleKey: 'operations_coordinator', enabled: true, mode: 'draft_only' })
      .onConflictDoUpdate({ target: [tenantCrew.tenantId, tenantCrew.roleKey], set: { mode: 'draft_only' } });
    const messageId = '0b6f2a1e-4c3d-4e5f-9a8b-7c6d5e4f3a2b';
    const shipmentId = '1c7e3b2f-5d4e-4f6a-8b9c-8d7e6f5a4b3c';
    const { id } = await repo.createApproval(
      other.scope,
      {
        crewRoleKey: 'operations_coordinator',
        kind: 'link_message',
        title: 'Which shipment?',
        payload: { messageId, candidateShipmentIds: [shipmentId], chosenShipmentId: shipmentId },
        idempotencyKey: newTraceId(),
      },
      { rules: DEFAULT_RULES, now },
    );
    const owner = { id: other.owner.id, name: 'Owner', role: 'owner' as const, approvalLimitMinor: null };
    expect(
      await repo.approveApproval(other.scope, { id, user: owner, rules: DEFAULT_RULES, now, timeZone: TZ }),
    ).toMatchObject({ ok: true, status: 'approved' });
  });
});

describe('rejectApproval and cancelApproval', () => {
  it('needs a note for "Other", stores the reason, and refuses decided approvals', async () => {
    const { id } = await quoteApproval(1000);
    const base = { id, user: staff, rules: DEFAULT_RULES, now, timeZone: TZ };
    expect(await repo.rejectApproval(t.scope, { ...base, reason: 'other', note: '  ' })).toMatchObject({
      ok: false,
      code: 'reason_required',
    });
    expect(
      await repo.rejectApproval(t.scope, { ...base, reason: 'wrong_price', note: 'Margin too low' }),
    ).toMatchObject({
      ok: true,
      status: 'rejected',
    });
    expect((await repo.getApproval(t.scope, id))!.decisionNote).toBe('wrong_price: Margin too low');
    const [memory] = await unwrap(db).select().from(memoryItems).where(eq(memoryItems.sourceApprovalId, id));
    expect(memory).toMatchObject({ kind: 'example', active: true, context: { rejectReason: 'wrong_price' } });
    expect(await repo.rejectApproval(t.scope, { ...base, reason: 'wrong_price', note: null })).toMatchObject({
      ok: true,
      repeat: true,
    });
    expect(await decide(id, manager)).toMatchObject({ ok: false, code: 'decided' });
  });

  it('a user who cannot approve it cannot reject it either (B124)', async () => {
    const { id } = await quoteApproval(30_000_000);
    const base = { id, rules: DEFAULT_RULES, now, timeZone: TZ, reason: 'wrong_price' as const, note: null };
    expect(await repo.rejectApproval(t.scope, { ...base, user: staff })).toMatchObject({
      ok: false,
      code: 'not_allowed',
    });
    expect((await repo.getApproval(t.scope, id))!.status).toBe('pending');
    // Inside a personal limit a staff member may say no as well as yes.
    const { id: small } = await quoteApproval(1000);
    expect(
      await repo.rejectApproval(t.scope, {
        ...base,
        id: small,
        user: { ...staff, approvalLimitMinor: 5000 },
      }),
    ).toMatchObject({ ok: true, status: 'rejected' });
  });

  it('withdraws a pending approval with a note, once', async () => {
    const { id } = await quoteApproval(1000);
    expect(await repo.cancelApproval(t.scope, id, 'The customer answered meanwhile', now)).toBe(true);
    expect(await repo.cancelApproval(t.scope, id, 'again', now)).toBe(false);
    expect((await repo.getApproval(t.scope, id))!.status).toBe('cancelled');
  });
});

describe('expiry and the full queue', () => {
  it('expires pending approvals past their time once, and lists locked approvals in the queue', async () => {
    const { id } = await quoteApproval(30_000_000);
    expect((await repo.pendingQueue(t.scope)).some((a) => a.id === id && a.requiredRole === 'owner')).toBe(
      true,
    );
    await unwrap(db)
      .update(approvals)
      .set({ expiresAt: new Date(now.getTime() - 1) })
      .where(eq(approvals.id, id));
    expect(await approvalExpiryRepo.expireDueApprovals(asSystem(db), now)).toBeGreaterThanOrEqual(1);
    expect((await repo.getApproval(t.scope, id))!.status).toBe('expired');
    expect(await approvalExpiryRepo.expireDueApprovals(asSystem(db), now)).toBe(0);
  });
});

describe('what a closed approval held is let go (final review, B90)', () => {
  const freshQuote = async () => {
    const [q] = await unwrap(db)
      .insert(quotes)
      .values({ tenantId: t.id, number: `Q-${newTraceId().slice(-6)}`, status: 'pending_approval' })
      .returning({ id: quotes.id });
    return q!.id;
  };
  const sendQuote = (qid: string) =>
    repo.createApproval(
      t.scope,
      {
        crewRoleKey: 'pricing_officer',
        kind: 'send_quote',
        title: 'Quote ready',
        payload: { quoteId: qid, message: email() },
        subjectType: 'quote',
        subjectId: qid,
        amountMinor: 1000,
        currency: 'AED',
        idempotencyKey: `send_quote:${newTraceId()}`,
      },
      { rules: DEFAULT_RULES, now },
    );
  const quoteStatus = async (qid: string) =>
    (await unwrap(db).select({ s: quotes.status }).from(quotes).where(eq(quotes.id, qid)))[0]!.s;

  it('a rejected quote goes back to a draft; an expired one becomes expired', async () => {
    const rejected = await freshQuote();
    const r = await sendQuote(rejected);
    await repo.rejectApproval(t.scope, {
      id: r.id,
      user: staff,
      reason: 'other',
      note: 'customer called',
      rules: DEFAULT_RULES,
      now,
      timeZone: TZ,
    });
    expect(await quoteStatus(rejected)).toBe('draft');

    const late = await freshQuote();
    const e = await sendQuote(late);
    await unwrap(db)
      .update(approvals)
      .set({ expiresAt: new Date(now.getTime() - 1) })
      .where(eq(approvals.id, e.id));
    await approvalExpiryRepo.expireDueApprovals(asSystem(db), now, { tenantId: t.id });
    expect(await quoteStatus(late)).toBe('expired');
  });

  it("an expired batch's invoices go back to ready to post", async () => {
    const [inv] = await unwrap(db)
      .insert(supplierInvoices)
      .values({ tenantId: t.id, status: 'pending_approval', currency: 'AED' })
      .returning({ id: supplierInvoices.id });
    const { id } = await repo.createApproval(
      t.scope,
      {
        crewRoleKey: 'accounts_payable_officer',
        kind: 'post_supplier_invoice',
        title: 'Post 1 invoice',
        payload: { invoiceIds: [inv!.id] },
        idempotencyKey: `post:${newTraceId()}`,
      },
      { rules: DEFAULT_RULES, now },
    );
    await unwrap(db)
      .update(approvals)
      .set({ expiresAt: new Date(now.getTime() - 1) })
      .where(eq(approvals.id, id));
    await approvalExpiryRepo.expireDueApprovals(asSystem(db), now, { tenantId: t.id });
    const [row] = await unwrap(db)
      .select({ s: supplierInvoices.status })
      .from(supplierInvoices)
      .where(eq(supplierInvoices.id, inv!.id));
    expect(row!.s).toBe('ready_to_post');
  });
});

describe('execution state', () => {
  it('claims once, retries after a failure, fails at the end, and lets a user retry', async () => {
    const { id } = await quoteApproval(1000);
    await decide(id, staff);
    const claimed = await repo.claimForExecution(t.scope, id, now);
    expect(claimed).toMatchObject({ status: 'executing', attempts: 1 });
    expect(await repo.claimForExecution(t.scope, id, now)).toBeNull();
    await repo.markExecutionFailed(t.scope, id, 'Graph unreachable', false, now);
    expect((await repo.getApproval(t.scope, id))!.status).toBe('approved');
    expect(await repo.claimForExecution(t.scope, id, now)).toMatchObject({ attempts: 2 });
    await repo.markExecutionFailed(t.scope, id, 'Graph unreachable', true, now);
    expect((await repo.getApproval(t.scope, id))!).toMatchObject({
      status: 'failed',
      executionError: 'Graph unreachable',
    });
    expect(await retry(id, staff)).toEqual({ ok: true });
    expect(await retry(id, staff)).toMatchObject({ ok: false, code: 'decided' });
    expect(await repo.claimForExecution(t.scope, id, now)).toMatchObject({ attempts: 3 });
    await repo.recordOutbound(t.scope, {
      approvalId: id,
      seq: 0,
      channel: 'email',
      adapter: 'demo',
      externalId: 'x',
      status: 'sent',
      sentAt: now,
    });
    await repo.recordOutbound(t.scope, {
      approvalId: id,
      seq: 0,
      channel: 'email',
      adapter: 'demo',
      externalId: 'y',
      status: 'sent',
      sentAt: now,
    });
    expect(await repo.sentMessages(t.scope, id)).toHaveLength(1);
    await repo.markExecuted(t.scope, id, { sent: 1 }, now, 'Sent quote Q-9001');
    expect((await repo.getApproval(t.scope, id))!).toMatchObject({
      status: 'executed',
      executionError: null,
    });
  });

  it('Retry runs the approve checks again (limit)', async () => {
    const { id } = await quoteApproval(6_000_000);
    await decide(id, manager);
    await repo.claimForExecution(t.scope, id, now);
    await repo.markExecutionFailed(t.scope, id, 'Mailbox disconnected', true, now);
    expect(await retry(id, staff)).toMatchObject({ ok: false, code: 'not_allowed' });
    expect(await retry(id, manager)).toEqual({ ok: true });
  });

  it('never re-claims an interrupted execution; recovery fails it and finds stuck approvals', async () => {
    const { id } = await quoteApproval(1000);
    await decide(id, staff);
    await repo.claimForExecution(t.scope, id, now);
    expect(await repo.claimForExecution(t.scope, id, new Date(now.getTime() + 11 * 60_000))).toBeNull();
    const later = new Date(now.getTime() + 11 * 60_000);
    const failed = await approvalExpiryRepo.failInterrupted(asSystem(db), later, { tenantId: t.id });
    expect(failed.map((f) => f.id)).toContain(id);
    expect((await repo.getApproval(t.scope, id))!).toMatchObject({ status: 'failed' });

    const stuck = await quoteApproval(1000);
    await decide(stuck.id, staff);
    const ids = async (at: Date) =>
      (await approvalExpiryRepo.claimStuckApproved(asSystem(db), at, { tenantId: t.id })).map((a) => a.id);
    expect(await ids(now)).not.toContain(stuck.id);
    expect(await ids(new Date(now.getTime() + 16 * 60_000))).toContain(stuck.id);
  });

  it('a sent quote becomes sent; a draft-only switch after approval copies instead', async () => {
    const [q] = await unwrap(db)
      .insert(quotes)
      .values({
        tenantId: t.id,
        number: `Q-${newTraceId().slice(-5)}`,
        sourceChannel: 'email',
        status: 'pending_approval',
      })
      .returning({ id: quotes.id });
    const { id } = await repo.createApproval(
      t.scope,
      {
        crewRoleKey: 'pricing_officer',
        kind: 'send_quote',
        title: 'Send it',
        payload: { quoteId: q!.id, message: email() },
        amountMinor: 1000,
        idempotencyKey: newTraceId(),
      },
      { rules: DEFAULT_RULES, now },
    );
    await decide(id, staff);
    await repo.claimForExecution(t.scope, id, now);
    await repo.markExecuted(t.scope, id, { sent: 1 }, now, 'Sent');
    const [sent] = await unwrap(db).select().from(quotes).where(eq(quotes.id, q!.id));
    expect(sent).toMatchObject({ status: 'sent' });
    expect(sent!.sentAt?.getTime()).toBe(now.getTime());

    const copy = await quoteApproval(1000);
    await decide(copy.id, staff);
    await repo.claimForExecution(t.scope, copy.id, now);
    await repo.markCopiedAtExecution(t.scope, copy.id, now);
    expect((await repo.getApproval(t.scope, copy.id))!.status).toBe('copied');
  });
});
