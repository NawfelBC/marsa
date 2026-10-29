import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestTenant, createTestUser, testDb, type TestTenant } from '../test/factories';
import { approvalsRepo, filesRepo, pricingRepo, quotesRepo, rateRequestsRepo } from './repos';
import { unwrap } from './scope';
import {
  connections,
  documents,
  files,
  messages,
  organizations,
  quotes,
  rateRequestRecipients,
  rateRequests,
  rates,
  rateSheets,
  tenantCrew,
} from './schema';

// Rate requests and rate sheets after the M9 review: the deadline runs from sending, unticked partners
// are not recipients, a turned-down request hands the quote to a person, one pricing run at a time, a
// reply stored once, and a new sheet ends the older one the day before it starts.

const db = testDb();
afterAll(() => db.close());
const TZ = 'Asia/Dubai';
const now = new Date('2026-10-27T06:00:00Z'); // Tuesday 10:00 in Dubai
let t: TestTenant;
let manager: approvalsRepo.ApprovingUser;
let partners: string[];

async function quote(status: 'needs_rates' | 'pricing' | 'draft' = 'needs_rates') {
  const [q] = await unwrap(db)
    .insert(quotes)
    .values({ tenantId: t.id, number: `Q-${newTraceId().slice(-6)}`, status, updatedAt: now })
    .returning({ id: quotes.id });
  return q!.id;
}

const requestFor = (quoteId: string) =>
  rateRequestsRepo.createRateRequest(t.scope, {
    quoteId,
    lane: { origin: 'Jebel Ali', destination: 'Nairobi' },
    cargo: {},
    deadlineAt: new Date(now.getTime() + 3_600_000),
    partnerIds: partners,
    now,
  });

const draft = (partnerId: string, ref: string) => ({
  partnerOrganizationId: partnerId,
  message: {
    channel: 'email' as const,
    to: [{ email: 'rates@partner.example', name: 'Partner' }],
    subject: `[${ref}] Rate request`,
    body: 'Please quote Jebel Ali to Nairobi door.',
  },
});

async function approval(requestId: string, ref: string, asked: string[]) {
  return approvalsRepo.createApproval(
    t.scope,
    {
      crewRoleKey: 'procurement_officer',
      kind: 'send_rate_requests',
      title: 'Ask partners',
      payload: { rateRequestId: requestId, requests: asked.map((p) => draft(p, ref)) },
      subjectType: 'rate_request',
      subjectId: requestId,
      idempotencyKey: `send_rate_requests:${requestId}`,
    },
    { rules: DEFAULT_RULES, now },
  );
}

beforeAll(async () => {
  t = await createTestTenant(db);
  const m = await createTestUser(db, t.id, { role: 'manager', name: 'Reema Manager', department: 'sales' });
  manager = { id: m.id, name: m.name, role: 'manager', approvalLimitMinor: null };
  await unwrap(db)
    .insert(tenantCrew)
    .values({ tenantId: t.id, roleKey: 'procurement_officer', enabled: true, mode: 'normal' })
    .onConflictDoNothing();
  const rows = await unwrap(db)
    .insert(organizations)
    .values(
      ['Nairobi Freight', 'Kilima Logistics'].map((name) => ({
        tenantId: t.id,
        name,
        nameNormalized: name.toLowerCase(),
        kind: 'partner_agent' as const,
        emails: [`rates@${name.split(' ')[0]!.toLowerCase()}.example`],
      })),
    )
    .returning({ id: organizations.id });
  partners = rows.map((r) => r.id);
});

describe('sending rate requests', () => {
  it('the deadline runs from sending, and partners the approver unticked are no longer asked', async () => {
    const quoteId = await quote();
    const request = await requestFor(quoteId);
    const { id } = await approval(request.id, request.ref, [partners[0]!]);
    expect(await rateRequestsRepo.hasLiveApproval(t.scope, request.id)).toBe(true);
    await approvalsRepo.approveApproval(t.scope, {
      id,
      user: manager,
      rules: DEFAULT_RULES,
      now,
      timeZone: TZ,
    });
    const sentAt = new Date(now.getTime() + 2 * 3_600_000); // approved at 10:00, executed at 12:00
    await approvalsRepo.claimForExecution(t.scope, id, sentAt);
    await approvalsRepo.markExecuted(t.scope, id, { sent: 1 }, sentAt, 'Sent');
    const [row] = await unwrap(db).select().from(rateRequests).where(eq(rateRequests.id, request.id));
    expect(row!.status).toBe('sent');
    expect(row!.lane.sentAt).toBe(sentAt.toISOString());
    expect(row!.deadlineAt!.getTime()).toBeGreaterThan(sentAt.getTime());
    const recipients = await unwrap(db)
      .select({ partnerId: rateRequestRecipients.partnerId })
      .from(rateRequestRecipients)
      .where(eq(rateRequestRecipients.rateRequestId, request.id));
    expect(recipients.map((r) => r.partnerId)).toEqual([partners[0]]);
  });

  it('turned down: the request closes and the quote goes to a person', async () => {
    const quoteId = await quote();
    const request = await requestFor(quoteId);
    const { id } = await approval(request.id, request.ref, partners);
    await approvalsRepo.rejectApproval(t.scope, {
      id,
      user: manager,
      reason: 'not_needed',
      note: null,
      rules: DEFAULT_RULES,
      now,
      timeZone: TZ,
    });
    const [r] = await unwrap(db).select().from(rateRequests).where(eq(rateRequests.id, request.id));
    expect(r!.status).toBe('closed');
    const [q] = await unwrap(db).select().from(quotes).where(eq(quotes.id, quoteId));
    expect(q).toMatchObject({
      status: 'draft',
      handedToPersonReason: 'Partner rate requests were not sent: price it by hand',
    });
    expect(await rateRequestsRepo.hasLiveApproval(t.scope, request.id)).toBe(false);
  });

  it('partners still silent are listed for a reminder once', async () => {
    const quoteId = await quote();
    const request = await requestFor(quoteId);
    await unwrap(db)
      .update(rateRequests)
      .set({ status: 'sent', deadlineAt: new Date(now.getTime() + 3_600_000) })
      .where(eq(rateRequests.id, request.id));
    const waiting = (await rateRequestsRepo.awaitingReplies(t.scope, now)).filter((r) => r.id === request.id);
    expect(waiting.map((w) => w.partnerId).sort()).toEqual([...partners].sort());
    await rateRequestsRepo.markChased(t.scope, request.id, [partners[0]!], now);
    const after = (await rateRequestsRepo.awaitingReplies(t.scope, now)).filter((r) => r.id === request.id);
    expect(after.map((w) => w.partnerId)).toEqual([partners[1]]);
  });

  it('the same reply read twice is stored once', async () => {
    const quoteId = await quote();
    const request = await requestFor(quoteId);
    const [c] = await unwrap(db)
      .insert(connections)
      .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Demo' })
      .returning({ id: connections.id });
    const [m] = await unwrap(db)
      .insert(messages)
      .values({
        tenantId: t.id,
        connectionId: c!.id,
        channel: 'email',
        direction: 'inbound',
        externalId: newTraceId(),
      })
      .returning({ id: messages.id });
    const reply = {
      rateRequestId: request.id,
      partnerId: partners[0]!,
      messageId: m!.id,
      declined: false,
      priceLines: [],
      totalMinor: 284_000,
      currency: 'USD',
      validUntil: null,
      transitDays: 22,
      conditions: null,
      confidence: 0.9,
      now,
    };
    const first = await rateRequestsRepo.recordResponse(t.scope, reply);
    const again = await rateRequestsRepo.recordResponse(t.scope, reply);
    expect(again.responseId).toBe(first.responseId);
    expect(await rateRequestsRepo.responsesOf(t.scope, request.id)).toHaveLength(1);
  });
});

describe('one pricing run at a time', () => {
  it('two claims at once: one wins; a claim left half-way is taken again after 5 minutes', async () => {
    const id = await quote('needs_rates');
    const claims = await Promise.all([
      quotesRepo.claimForPricing(t.scope, id, now),
      quotesRepo.claimForPricing(t.scope, id, now),
    ]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(await quotesRepo.claimForPricing(t.scope, id, new Date(now.getTime() + 60_000))).toBe(false);
    expect(await quotesRepo.claimForPricing(t.scope, id, new Date(now.getTime() + 6 * 60_000))).toBe(true);
  });
});

describe('a new rate sheet and the older one', () => {
  const sheet = async (
    name: string,
    validFrom: string,
    validTo: string,
    opts: { carrierId?: string | null; mode?: 'air' | 'road'; replacesId?: string } = {},
  ) => {
    const id = await pricingRepo.createRateSheet(t.scope, {
      name,
      carrierId: opts.carrierId === undefined ? partners[0]! : opts.carrierId,
      mode: opts.mode ?? 'air',
      currency: 'AED',
      validFrom,
      validTo,
      fileId: null,
      uploadedBy: null,
    });
    await pricingRepo.activateRateSheet(t.scope, id, {
      rates: [
        {
          originCode: 'AEDXB',
          destinationCode: 'DEFRA',
          viaCode: null,
          carrierId: null,
          service: 'direct',
          routing: 'direct',
          transitDays: 1,
          unit: 'per_kg',
          breaks: [{ minQty: 0, priceMinor: 900 }],
          minChargeMinor: null,
          currency: 'AED',
          surcharges: [],
          validFrom,
          validTo,
          notes: null,
        },
      ],
      errors: [],
      routeCount: 1,
      mappingTemplateId: null,
      replacesId: opts.replacesId ?? null,
    });
    return id;
  };
  const read = async (id: string) => {
    const [s] = await unwrap(db).select().from(rateSheets).where(eq(rateSheets.id, id));
    const r = await unwrap(db)
      .select({ validTo: rates.validTo })
      .from(rates)
      .where(eq(rates.rateSheetId, id));
    return { status: s!.status, validTo: s!.validTo, rateValidTo: r[0]?.validTo };
  };

  it('a sheet from next month keeps October active until the day before; a backdated one changes nothing newer', async () => {
    const october = await sheet('October', '2026-10-01', '2026-10-31');
    await sheet('November', '2026-11-01', '2026-11-30');
    expect(await read(october)).toEqual({
      status: 'active',
      validTo: '2026-10-31',
      rateValidTo: '2026-10-31',
    });
    const mid = await sheet('Mid-October', '2026-10-15', '2026-11-14');
    expect(await read(october)).toEqual({
      status: 'active',
      validTo: '2026-10-14',
      rateValidTo: '2026-10-14',
    });
    // Imported late, starting before October: neither October nor Mid-October is shortened.
    await sheet('September', '2026-09-01', '2026-09-30');
    expect((await read(mid)).validTo).toBe('2026-11-14');
    expect((await read(october)).validTo).toBe('2026-10-14');
  });

  it('replacing a sheet with no carrier ends it the day before; a same-day correction stops it now', async () => {
    const road = { carrierId: null, mode: 'road' as const };
    const tariff = await sheet('Tariff', '2026-10-01', '2026-12-31', road);
    // Without a carrier nothing links two sheets: only the person's choice ends the old one.
    const other = await sheet('Other tariff', '2026-10-01', '2026-12-31', road);
    const next = await sheet('Tariff v2', '2026-11-01', '2026-12-31', { ...road, replacesId: tariff });
    expect(await read(tariff)).toEqual({
      status: 'active',
      validTo: '2026-10-31',
      rateValidTo: '2026-10-31',
    });
    expect((await read(other)).validTo).toBe('2026-12-31');
    await sheet('Tariff v2, corrected', '2026-11-01', '2026-12-31', { ...road, replacesId: next });
    expect((await read(next)).status).toBe('expired');
    // A sheet that is no longer active is left as it is.
    await sheet('Tariff v3', '2026-12-01', '2026-12-31', { ...road, replacesId: next });
    expect(await read(next)).toMatchObject({ status: 'expired', validTo: '2026-12-31' });
  });

  it('a stopped sheet is no longer quoted from, and stopping it twice changes nothing', async () => {
    const id = await sheet('Spot', '2026-10-01', '2026-12-31', { carrierId: null, mode: 'road' });
    const lane = { mode: 'road' as const, origins: ['AEDXB'], destinations: ['DEFRA'] };
    const own = await unwrap(db).select({ id: rates.id }).from(rates).where(eq(rates.rateSheetId, id));
    const quoted = async () =>
      (await pricingRepo.ratesForLane(t.scope, lane)).some((r) => own.some((o) => o.id === r.id));
    expect(await quoted()).toBe(true);
    expect(await pricingRepo.expireRateSheet(t.scope, id)).toBe(true);
    expect((await read(id)).status).toBe('expired');
    expect(await quoted()).toBe(false);
    expect(await pricingRepo.expireRateSheet(t.scope, id)).toBe(false);
    const other = await createTestTenant(db);
    const elsewhere = await sheet('Elsewhere', '2026-10-01', '2026-12-31', { carrierId: null, mode: 'road' });
    expect(await pricingRepo.expireRateSheet(other.scope, elsewhere)).toBe(false);
    expect((await read(elsewhere)).status).toBe('active');
  });

  it('sheets that came by email: spreadsheets read as rate sheets, of this company only', async () => {
    const attach = async (
      tenantId: string,
      filename: string,
      docType: 'rate_sheet' | 'commercial_invoice',
    ) => {
      const [f] = await unwrap(db)
        .insert(files)
        .values({
          tenantId,
          storageKey: `test/${newTraceId()}/${filename}`,
          filename,
          mimeType: 'application/octet-stream',
          sizeBytes: 100,
          sha256: newTraceId(),
          source: 'email_attachment',
        })
        .returning({ id: files.id });
      await unwrap(db).insert(documents).values({ tenantId, fileId: f!.id, docType });
      return f!.id;
    };
    const xlsx = await attach(t.id, 'MSC Q1.xlsx', 'rate_sheet');
    const csv = await attach(t.id, 'trucking.CSV', 'rate_sheet');
    await attach(t.id, 'rates.pdf', 'rate_sheet');
    await attach(t.id, 'invoice.xlsx', 'commercial_invoice');
    const other = await createTestTenant(db);
    await attach(other.id, 'theirs.xlsx', 'rate_sheet');
    const found = await filesRepo.emailedRateSheets(t.scope);
    expect(found.map((f) => f.fileId).sort()).toEqual([xlsx, csv].sort());
  });

  it('a sheet that could not be saved shows as failed', async () => {
    const id = await pricingRepo.createRateSheet(t.scope, {
      name: 'Broken',
      carrierId: null,
      mode: 'road',
      currency: 'AED',
      validFrom: '2026-10-01',
      validTo: null,
      fileId: null,
      uploadedBy: null,
    });
    await pricingRepo.markRateSheetFailed(t.scope, id);
    expect((await read(id)).status).toBe('failed');
  });
});
