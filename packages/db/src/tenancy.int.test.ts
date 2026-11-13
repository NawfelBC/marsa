import { newTraceId } from '@marsa/core/trace';
import { and, eq, gte, sql } from 'drizzle-orm';
import { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestTenant, createTestUser, dbErrorText, testDb, type TestTenant } from '../test/factories';
import * as audit from './audit';
import * as root from './index';
import { createNotification } from './notify-store';
import * as repos from './repos';
import { asOperator, asSystem, inTransaction, readOnlyTransaction, unwrap } from './scope';
import {
  aiCalls,
  approvals,
  crewTasks,
  demoInboxes,
  freeTimeAlerts,
  localCharges,
  marginRules,
  rateRequestRecipients,
  rateRequests,
  rateSheets,
  rates,
  auditLog,
  checks,
  documents,
  documentRequirements,
  connections,
  contacts,
  customerInvoices,
  files,
  jobEvents,
  mailboxes,
  memoryItems,
  evalRuns,
  messages,
  notifications,
  organizations,
  quotes,
  sequences,
  shipmentEvents,
  shipments,
  supplierInvoices,
  tenantCrew,
  users,
  tenderLanes,
  tenders,
  knowledgeChunks,
  knowledgeQuestions,
  knowledgeSources,
} from './schema';
import * as metricsModule from './metrics';
import { DEFAULT_RULES } from '@marsa/core/rules';
import * as seq from './sequences';

// Tenant isolation (04 §6, 10-testing §3.2): two tenants, and every exported tenant-scoped repository
// function is called with tenant B's scope against tenant A's data. A new repository function without a
// case here fails the "covers every function" test.

const db = testDb();
const TZ = 'Asia/Dubai';
let a: TestTenant;
let b: TestTenant;
let aStaffId: string;
let aOrgId: string;
let aShipmentId: string;
let aShipmentRef: string;
let aNotificationId: string;
let aFileId: string;
const aApprovalId = crypto.randomUUID();
let aAiCallId: string;
let aMemoryId: string;

const aiRecord = (traceId: string): repos.aiCallsRepo.AiCallRecord => ({
  crewRoleKey: 'operations_coordinator',
  promptKey: 'message.classify',
  promptVersion: 1,
  provider: 'fake',
  model: 'fake',
  tier: 'fast',
  input: {},
  outputRaw: '{}',
  outputParsed: {},
  schemaValid: true,
  repairAttempted: false,
  errorKind: null,
  errorMessage: null,
  tokensIn: 1,
  tokensOut: 1,
  costUsd: 0.5,
  latencyMs: 1,
  confidence: null,
  traceId,
  jobId: null,
  subjectType: null,
  subjectId: null,
  attempt: 1,
  replayOfId: null,
});

beforeAll(async () => {
  a = await createTestTenant(db);
  b = await createTestTenant(db);
  aStaffId = (await createTestUser(db, a.id, { role: 'staff', department: 'sales' })).id;
  aOrgId = (
    await repos.organizationsRepo.createOrganization(a.scope, {
      name: 'Al Majid Trading LLC',
      kind: 'customer',
      emails: ['hassan@almajid.example'],
    })
  ).id;
  await repos.organizationsRepo.createContact(a.scope, {
    organizationId: aOrgId,
    name: 'Hassan Al Majid',
    email: 'hassan@almajid.example',
  });
  const shipment = await repos.shipmentsRepo.createShipment(a.scope, {
    mode: 'air',
    direction: 'export',
    customerId: aOrgId,
  });
  aShipmentId = shipment.id;
  aShipmentRef = shipment.ref;
  for (const t of [a, b]) {
    await unwrap(db)
      .insert(tenantCrew)
      .values([
        { tenantId: t.id, roleKey: 'operations_coordinator', enabled: true, mode: 'normal' },
        { tenantId: t.id, roleKey: 'pricing_officer', enabled: true, mode: 'normal' },
      ]);
  }
  // Activity for tenant A only: a crew task, a pending approval and a requirement on its shipment, and an
  // open document cross-check.
  await unwrap(db).insert(auditLog).values({
    tenantId: a.id,
    actorType: 'crew',
    actorRoleKey: 'operations_coordinator',
    action: 'message.processed',
    summary: 'Operations Coordinator linked an email',
    feed: true,
    traceId: newTraceId(),
  });
  await unwrap(db)
    .insert(approvals)
    .values({
      id: aApprovalId,
      tenantId: a.id,
      crewRoleKey: 'pricing_officer',
      kind: 'send_quote',
      title: 'A only',
      payload: {},
      originalPayload: {},
      shipmentId: aShipmentId,
      amountMinor: 100_00,
      idempotencyKey: `iso-${a.id}`,
      traceId: newTraceId(),
    });
  await unwrap(db).insert(documentRequirements).values({
    tenantId: a.id,
    shipmentId: aShipmentId,
    docType: 'commercial_invoice',
    label: 'Commercial invoice',
    requiredForStage: 'customs',
    status: 'received',
  });
  aFileId = (
    await unwrap(db)
      .insert(files)
      .values({
        tenantId: a.id,
        storageKey: `test/${a.id}/a.pdf`,
        filename: 'a.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 10,
        sha256: 'x',
        source: 'upload',
      })
      .returning({ id: files.id })
  )[0]!.id;
  aAiCallId = await repos.aiCallsRepo.recordAiCall(a.scope, aiRecord(newTraceId()));
  aMemoryId = (
    await unwrap(db)
      .insert(memoryItems)
      .values({
        tenantId: a.id,
        crewRoleKey: 'operations_coordinator',
        promptKey: 'message.classify',
        kind: 'rule',
        title: 'A rule',
        instruction: 'A only',
      })
      .returning({ id: memoryItems.id })
  )[0]!.id;
  await unwrap(db).insert(checks).values({
    tenantId: a.id,
    kind: 'doc_crosscheck',
    subjectType: 'shipment',
    subjectId: aShipmentId,
    result: 'fail',
    severity: 'crit',
    message: 'A only',
  });
  aNotificationId = (
    await createNotification(a.scope, {
      userId: aStaffId,
      kind: 'system',
      title: 'Hello A',
      link: '/app/hello-a',
    })
  ).id;
});

afterAll(() => db.close());

type Case = () => Promise<void>;

/** A rate request of tenant A with one partner recipient, for the procurement cases (B251–B256). */
async function aRequestWithPartner(tag: string) {
  const [p] = await unwrap(db)
    .insert(organizations)
    .values({
      tenantId: a.id,
      name: `A partner ${tag} ${crypto.randomUUID().slice(0, 6)}`,
      nameNormalized: `a partner ${tag} ${crypto.randomUUID()}`,
      kind: 'partner_agent',
      emails: [`${tag}@partner-a.example`],
    })
    .returning({ id: organizations.id });
  const r = await repos.rateRequestsRepo.createRateRequest(a.scope, {
    quoteId: null,
    lane: { sentAt: new Date().toISOString() },
    cargo: {},
    deadlineAt: new Date(),
    partnerIds: [p!.id],
    now: new Date(),
  });
  return { r, partner: p!.id };
}

/** A supplier of tenant A with one contact (B271). */
async function aSupplierContact(tag: string) {
  const [p] = await unwrap(db)
    .insert(organizations)
    .values({
      tenantId: a.id,
      name: `A supplier ${tag} ${crypto.randomUUID().slice(0, 6)}`,
      nameNormalized: `a supplier ${tag} ${crypto.randomUUID()}`,
      kind: 'partner_agent',
      emails: [],
    })
    .returning({ id: organizations.id });
  const added = await repos.supplierContactsRepo.addSupplierContact(a.scope, p!.id, {
    name: `Desk ${tag}`,
    email: `${tag}@supplier-a.example`,
    phone: null,
    roleTitle: null,
    notes: null,
    priority: 1,
    coverage: { modes: [], legs: ['main'], lanes: [], cargo: [] },
  });
  if (!added.ok) throw new Error('contact not added');
  return { orgId: p!.id, contactId: added.id };
}

const CASES: Record<string, Record<string, Case>> = {
  supplierContactsRepo: {
    getSupplier: async () => {
      const s = await aSupplierContact('get');
      expect(await repos.supplierContactsRepo.getSupplier(a.scope, s.orgId)).not.toBeNull();
      expect(await repos.supplierContactsRepo.getSupplier(b.scope, s.orgId)).toBeNull();
    },
    listSupplierContacts: async () => {
      const s = await aSupplierContact('list');
      expect(await repos.supplierContactsRepo.listSupplierContacts(a.scope, s.orgId)).toHaveLength(1);
      expect(await repos.supplierContactsRepo.listSupplierContacts(b.scope, s.orgId)).toEqual([]);
    },
    routableContacts: async () => {
      const s = await aSupplierContact('route');
      expect((await repos.supplierContactsRepo.routableContacts(a.scope, [s.orgId])).size).toBe(1);
      expect((await repos.supplierContactsRepo.routableContacts(b.scope, [s.orgId])).size).toBe(0);
    },
    addSupplierContact: async () => {
      const s = await aSupplierContact('add');
      const r = await repos.supplierContactsRepo.addSupplierContact(b.scope, s.orgId, {
        name: 'B person',
        email: 'b@b.example',
        phone: null,
        roleTitle: null,
        notes: null,
        priority: 1,
        coverage: { modes: [], legs: [], lanes: [], cargo: [] },
      });
      expect(r).toEqual({ ok: false, reason: 'not_found' });
      expect(await repos.supplierContactsRepo.listSupplierContacts(a.scope, s.orgId)).toHaveLength(1);
    },
    updateSupplierContact: async () => {
      const s = await aSupplierContact('upd');
      const r = await repos.supplierContactsRepo.updateSupplierContact(b.scope, s.contactId, {
        name: 'Taken',
        email: 'taken@b.example',
        phone: null,
        roleTitle: null,
        notes: null,
        priority: 1,
        coverage: { modes: [], legs: [], lanes: [], cargo: [] },
      });
      expect(r).toEqual({ ok: false, reason: 'not_found' });
      const [c] = await repos.supplierContactsRepo.listSupplierContacts(a.scope, s.orgId);
      expect(c!.name).toBe('Desk upd');
    },
    setContactActive: async () => {
      const s = await aSupplierContact('act');
      expect(await repos.supplierContactsRepo.setContactActive(b.scope, s.contactId, false)).toEqual({
        ok: false,
        reason: 'not_found',
      });
      const [c] = await repos.supplierContactsRepo.listSupplierContacts(a.scope, s.orgId);
      expect(c!.active).toBe(true);
    },
    setDefaultContact: async () => {
      const s = await aSupplierContact('def');
      expect((await repos.supplierContactsRepo.setDefaultContact(b.scope, s.contactId)).ok).toBe(false);
    },
    setContactsPerLeg: async () => {
      const s = await aSupplierContact('per');
      expect(await repos.supplierContactsRepo.setContactsPerLeg(b.scope, s.orgId, 3)).toBe(false);
      expect((await repos.supplierContactsRepo.getSupplier(a.scope, s.orgId))!.contactsPerLeg).toBe(1);
    },
    decideSuggestion: async () => {
      const s = await aSupplierContact('sug');
      await repos.supplierContactsRepo.suggestContact(a.scope, s.orgId, {
        email: 'past@supplier-a.example',
        name: 'Past sender',
        coverage: { modes: ['air'], legs: ['main'], lanes: [], cargo: [] },
      });
      const past = (await repos.supplierContactsRepo.listSupplierContacts(a.scope, s.orgId)).find(
        (c) => c.email === 'past@supplier-a.example',
      )!;
      expect(
        (await repos.supplierContactsRepo.decideSuggestion(b.scope, past.id, { confirm: true })).ok,
      ).toBe(false);
    },
    syncContactsWithEmails: async () => {
      const s = await aSupplierContact('sync');
      await inTransaction(b.scope, (tx) =>
        repos.supplierContactsRepo.syncContactsWithEmails(tx, s.orgId, {
          name: 'B',
          emails: ['b-sync@b.example'],
          removed: ['sync@supplier-a.example'],
        }),
      );
      const list = await repos.supplierContactsRepo.listSupplierContacts(a.scope, s.orgId);
      expect(list.map((c) => [c.email, c.active])).toEqual([['sync@supplier-a.example', true]]);
    },
    suggestContact: async () => {
      const s = await aSupplierContact('sc');
      expect(
        await repos.supplierContactsRepo.suggestContact(b.scope, s.orgId, {
          email: 'x@b.example',
          name: null,
          coverage: { modes: [], legs: ['main'], lanes: [], cargo: [] },
        }),
      ).toBe('unchanged');
      expect(await repos.supplierContactsRepo.listSupplierContacts(a.scope, s.orgId)).toHaveLength(1);
    },
    suggestFromRateMemory: async () => {
      const s = await aSupplierContact('mem');
      expect(await repos.supplierContactsRepo.suggestFromRateMemory(b.scope)).toMatchObject({
        added: 0,
        suggested: 0,
      });
      expect(await repos.supplierContactsRepo.listSupplierContacts(a.scope, s.orgId)).toHaveLength(1);
    },
    suggestionCounts: async () => {
      const s = await aSupplierContact('cnt');
      await repos.supplierContactsRepo.suggestContact(a.scope, s.orgId, {
        email: 'cnt-past@supplier-a.example',
        name: null,
        coverage: { modes: ['air'], legs: ['main'], lanes: [], cargo: [] },
      });
      expect((await repos.supplierContactsRepo.suggestionCounts(a.scope)).get(s.orgId)).toBe(1);
      expect((await repos.supplierContactsRepo.suggestionCounts(b.scope)).has(s.orgId)).toBe(false);
    },
  },
  tenantsRepo: {
    setCrewMode: async () => {
      const summary = 'B paused its Operations Coordinator';
      expect(
        await repos.tenantsRepo.setCrewMode(b.scope, {
          roleKey: 'operations_coordinator',
          mode: 'off',
          summary,
          now: new Date(),
        }),
      ).not.toBeNull();
      expect(await repos.tenantsRepo.crewMode(a.scope, 'operations_coordinator')).toBe('normal');
      await repos.tenantsRepo.setCrewMode(b.scope, {
        roleKey: 'operations_coordinator',
        mode: 'normal',
        summary,
        now: new Date(),
      });
    },
    setCrewSettings: async () => {
      await repos.tenantsRepo.setCrewSettings(b.scope, {
        roleKey: 'operations_coordinator',
        settings: { ignoreSenders: ['b-only@x.test'] },
        summary: 'B ignores a sender',
        now: new Date(),
      });
      expect(await repos.tenantsRepo.crewSettings(a.scope, 'operations_coordinator')).not.toEqual({
        ignoreSenders: ['b-only@x.test'],
      });
      await repos.tenantsRepo.setCrewSettings(b.scope, {
        roleKey: 'operations_coordinator',
        settings: {},
        summary: 'B back to no settings',
        now: new Date(),
      });
    },
    goldenTestPassed: async () => {
      await unwrap(db)
        .insert(evalRuns)
        .values({
          tenantId: a.id,
          suite: 'brief.write',
          provider: 'gemini',
          finishedAt: new Date(),
          summary: { thresholdsPassed: true },
        });
      await unwrap(db)
        .insert(evalRuns)
        .values({
          tenantId: b.id,
          suite: 'brief.write',
          provider: 'fake (recordings)',
          finishedAt: new Date(),
          summary: { thresholdsPassed: true },
        });
      const args = { suites: ['brief.write'], since: new Date(Date.now() - 60_000) };
      // B's only passing run replayed recordings: it does not count.
      expect(await repos.tenantsRepo.goldenTestPassed(b.scope, args)).toBe(false);
      expect(await repos.tenantsRepo.goldenTestPassed(a.scope, args)).toBe(true);
    },
    switchDemoPackage: async () => {
      const before = (await repos.tenantsRepo.getTenant(a.scope)).package;
      // B switches its own tenant only (and B is not a demo tenant: nothing changes at all).
      expect(
        await repos.tenantsRepo.switchDemoPackage(b.scope, {
          package: 'full',
          crew: [{ roleKey: 'tender_analyst', enabled: true, mode: 'normal' }],
          now: new Date(),
        }),
      ).toBe(false);
      expect((await repos.tenantsRepo.getTenant(a.scope)).package).toBe(before);
      expect(await repos.tenantsRepo.crewMode(a.scope, 'tender_analyst')).toBeNull();
    },
    crewMode: async () => {
      expect(await repos.tenantsRepo.crewMode(b.scope, 'operations_coordinator')).toBe('normal');
      expect(await repos.tenantsRepo.crewMode(b.scope, 'credit_controller')).toBeNull();
    },
    getTenant: async () => expect((await repos.tenantsRepo.getTenant(b.scope)).id).toBe(b.id),
    getRules: async () => {
      await repos.tenantsRepo.updateSettings(a.scope, { pricing: { defaultMarkupPercent: 21 } });
      expect((await repos.tenantsRepo.getRules(b.scope)).pricing.defaultMarkupPercent).toBe(14);
    },
    updateSettings: async () => {
      await repos.tenantsRepo.updateSettings(b.scope, { pricing: { minimumMarginPercent: 12 } }, [
        'pricing.minimumMarginPercent',
      ]);
      expect((await repos.tenantsRepo.getRules(a.scope)).pricing.minimumMarginPercent).toBe(10);
    },
    mergeSettings: async () =>
      expect(repos.tenantsRepo.mergeSettings({ a: 1 }, { b: 2 })).toEqual({ a: 1, b: 2 }),
    listCrew: async () => {
      const ofB = await repos.tenantsRepo.listCrew(b.scope);
      expect(ofB.length).toBeGreaterThan(0);
      expect(ofB.every((r) => r.tenantId === b.id)).toBe(true);
      expect((await repos.tenantsRepo.listCrew(a.scope)).every((r) => r.tenantId === a.id)).toBe(true);
    },
    listConnections: async () => expect(await repos.tenantsRepo.listConnections(b.scope)).toEqual([]),
    demoClockOffsetMs: async () => {
      // Non-demo tenants have no demo clock, whatever another tenant's seed recorded.
      expect(await repos.tenantsRepo.demoClockOffsetMs(b.scope)).toBeNull();
    },
    demoClockSetAt: async () => {
      expect(await repos.tenantsRepo.demoClockSetAt(b.scope)).toBeNull();
    },
    crewSettings: async () => {
      await unwrap(db)
        .update(tenantCrew)
        .set({ settings: { ignoreSenders: ['a-only@x.test'] } })
        .where(and(eq(tenantCrew.tenantId, a.id), eq(tenantCrew.roleKey, 'operations_coordinator')));
      expect(await repos.tenantsRepo.crewSettings(b.scope, 'operations_coordinator')).toEqual({});
      expect(await repos.tenantsRepo.crewSettings(a.scope, 'operations_coordinator')).toEqual({
        ignoreSenders: ['a-only@x.test'],
      });
    },
    mailboxFor: async () => {
      const [conn] = await unwrap(db)
        .insert(connections)
        .values({ tenantId: a.id, kind: 'demo_email', status: 'connected', displayName: 'A sales' })
        .returning({ id: connections.id });
      await unwrap(db)
        .insert(mailboxes)
        .values({
          tenantId: a.id,
          connectionId: conn!.id,
          address: `quotes-${newTraceId()}@a.test`,
          purpose: 'quotes',
        });
      expect(await repos.tenantsRepo.mailboxFor(a.scope, 'quotes')).not.toBeNull();
      // B's own quotes mailbox (if the fixture has one) is never A's.
      const ofB = await repos.tenantsRepo.mailboxFor(b.scope, 'quotes');
      if (ofB) {
        const [row] = await unwrap(db)
          .select({ t: mailboxes.tenantId })
          .from(mailboxes)
          .where(eq(mailboxes.id, ofB));
        expect(row!.t).toBe(b.id);
      }
    },
    mailboxPurpose: async () => {
      const [conn] = await unwrap(db)
        .insert(connections)
        .values({ tenantId: a.id, kind: 'demo_email', status: 'connected', displayName: 'A quotes' })
        .returning({ id: connections.id });
      const [box] = await unwrap(db)
        .insert(mailboxes)
        .values({
          tenantId: a.id,
          connectionId: conn!.id,
          address: `quotes-${newTraceId()}@a.test`,
          purpose: 'quotes',
        })
        .returning({ id: mailboxes.id });
      expect(await repos.tenantsRepo.mailboxPurpose(b.scope, box!.id)).toBeNull();
      expect(await repos.tenantsRepo.mailboxPurpose(a.scope, box!.id)).toBe('quotes');
    },
    businessNow: async () => {
      const real = new Date('2026-10-27T05:00:00Z');
      expect(await repos.tenantsRepo.businessNow(b.scope, real)).toEqual(real);
    },
    demoAnchorInstant: async () => {
      // Two demo companies: one's seed anchor never sets the other's clock.
      const seeded = await createTestTenant(db, { name: 'Anchor Demo A', isDemo: true });
      const other = await createTestTenant(db, { name: 'Anchor Demo B', isDemo: true });
      await unwrap(db)
        .insert(auditLog)
        .values({
          tenantId: seeded.id,
          actorType: 'operator',
          action: 'demo.seeded',
          summary: 'Demo data loaded',
          details: { anchor: { date: '2026-10-27', time: '09:46', timeZone: 'Asia/Dubai' } },
          traceId: newTraceId(),
        });
      expect(await repos.tenantsRepo.demoAnchorInstant(other.scope)).toBeNull();
      expect((await repos.tenantsRepo.demoAnchorInstant(seeded.scope))?.toISOString()).toBe(
        '2026-10-27T05:46:00.000Z',
      );
    },
  },
  usersRepo: {
    whatsappInUse: async () => {
      await unwrap(db).insert(contacts).values({
        tenantId: a.id,
        organizationId: aOrgId,
        name: 'A contact',
        whatsappPhone: '+971 58 888 0001',
      });
      expect(await repos.usersRepo.whatsappInUse(a.scope, '+971588880001', aStaffId)).toBe('contact');
      expect(await repos.usersRepo.whatsappInUse(b.scope, '+971588880001', b.owner.id)).toBeNull();
    },
    listUsers: async () => {
      const ids = (await repos.usersRepo.listUsers(b.scope)).map((u) => u.id);
      expect(ids).not.toContain(aStaffId);
      expect(ids).not.toContain(a.owner.id);
    },
    getUser: async () => {
      expect(await repos.usersRepo.getUser(b.scope, aStaffId)).toBeNull();
      expect((await repos.usersRepo.getUser(a.scope, aStaffId))?.id).toBe(aStaffId);
    },
    updateUser: async () => {
      expect(await repos.usersRepo.updateUser(b.scope, aStaffId, { name: 'Hijacked' })).toEqual({
        ok: false,
        error: 'not_found',
      });
      const row = await unwrap(db).select({ name: users.name }).from(users).where(eq(users.id, aStaffId));
      expect(row[0]?.name).not.toBe('Hijacked');
    },
    setUserActive: async () => {
      expect(await repos.usersRepo.setUserActive(b.scope, aStaffId, false)).toEqual({
        ok: false,
        error: 'not_found',
      });
      expect((await repos.usersRepo.getUser(a.scope, aStaffId))?.isActive).toBe(true);
    },
    inviteUser: async () => {
      const result = await repos.usersRepo.inviteUser(
        b.scope,
        { email: `new-b-${Date.now()}@test.marsa`, name: 'New B', role: 'staff', department: 'sales' },
        new Date(),
      );
      expect(result.ok).toBe(true);
      if (result.ok) expect(await repos.usersRepo.getUser(a.scope, result.userId)).toBeNull();
    },
    reissueInvite: async () => {
      const invited = await repos.usersRepo.inviteUser(
        a.scope,
        { email: `pending-${Date.now()}@test.marsa`, name: 'Pending A', role: 'staff', department: null },
        new Date(),
      );
      if (!invited.ok) throw new Error('invite failed');
      expect(await repos.usersRepo.reissueInvite(b.scope, invited.userId, new Date())).toBeNull();
    },
    INVITE_TTL_MS: async () => expect(repos.usersRepo.INVITE_TTL_MS).toBe(7 * 24 * 3600 * 1000),
  },
  organizationsRepo: {
    createOrganization: async () => {
      const org = await repos.organizationsRepo.createOrganization(b.scope, {
        name: 'B only',
        kind: 'customer',
      });
      expect(await repos.organizationsRepo.getOrganization(a.scope, org.id)).toBeNull();
    },
    savePartner: async () => {
      const partner = {
        name: `Tenancy Partner ${newTraceId().slice(-6)}`,
        country: 'KE',
        covers: [],
        services: [],
        emails: ['rates@tenancy-partner.example'],
        preferred: false,
        language: 'en' as const,
        type: 'agent' as const,
      };
      const saved = await repos.organizationsRepo.savePartner(a.scope, null, partner);
      if (!saved.ok) throw new Error('not saved');
      // B cannot change A's partner, and the same name in B is B's own new partner.
      expect(await repos.organizationsRepo.savePartner(b.scope, saved.id, partner)).toEqual({
        ok: false,
        reason: 'not_found',
      });
      const inB = await repos.organizationsRepo.savePartner(b.scope, null, partner);
      expect(inB).toMatchObject({ ok: true, created: true });
      expect((await repos.organizationsRepo.getOrganization(a.scope, saved.id))?.emails).toEqual([
        'rates@tenancy-partner.example',
      ]);
    },
    archivePartner: async () => {
      const saved = await repos.organizationsRepo.savePartner(a.scope, null, {
        name: `Tenancy Archive ${newTraceId().slice(-6)}`,
        country: 'KE',
        covers: [],
        services: [],
        emails: ['rates@tenancy-archive.example'],
        preferred: false,
        language: 'en',
      });
      if (!saved.ok) throw new Error('not saved');
      expect(await repos.organizationsRepo.archivePartner(b.scope, saved.id, new Date())).toBe(false);
      expect((await repos.organizationsRepo.getOrganization(a.scope, saved.id))?.archivedAt).toBeNull();
    },
    importPartners: async () => {
      const name = `Tenancy Import ${newTraceId().slice(-6)}`;
      const base = {
        country: 'KE',
        covers: [],
        services: [],
        preferred: false,
        language: 'en' as const,
      };
      await repos.organizationsRepo.savePartner(a.scope, null, {
        ...base,
        name,
        emails: ['a@tenancy-import.example'],
      });
      // B's import of the same name adds B's own partner and leaves A's untouched.
      expect(
        await repos.organizationsRepo.importPartners(b.scope, [
          { ...base, name, emails: ['b@tenancy-import.example'] },
        ]),
      ).toMatchObject({ added: 1, updated: 0 });
      const inA = (await repos.organizationsRepo.listOrganizations(a.scope, { kind: 'partner_agent' })).find(
        (o) => o.name === name,
      );
      expect(inA?.emails).toEqual(['a@tenancy-import.example']);
    },
    getOrganization: async () => {
      expect(await repos.organizationsRepo.getOrganization(b.scope, aOrgId)).toBeNull();
      expect((await repos.organizationsRepo.getOrganization(a.scope, aOrgId))?.id).toBe(aOrgId);
    },
    listOrganizations: async () =>
      expect((await repos.organizationsRepo.listOrganizations(b.scope)).map((o) => o.id)).not.toContain(
        aOrgId,
      ),
    createContact: async () =>
      expect(
        repos.organizationsRepo.createContact(b.scope, { organizationId: aOrgId, name: 'Intruder' }),
      ).rejects.toThrow(/not found/),
    listContacts: async () => expect(await repos.organizationsRepo.listContacts(b.scope, aOrgId)).toEqual([]),
  },
  shipmentsRepo: {
    createShipment: async () => {
      const s = await repos.shipmentsRepo.createShipment(b.scope, { mode: 'road', direction: 'export' });
      expect(await repos.shipmentsRepo.getShipment(a.scope, s.id)).toBeNull();
      // Forged references to A's rows are refused by the database (composite tenant keys, 0004).
      for (const forged of [{ customerId: aOrgId }, { carrierId: aOrgId }, { assignedUserId: aStaffId }]) {
        expect(
          await dbErrorText(
            repos.shipmentsRepo.createShipment(b.scope, { mode: 'road', direction: 'export', ...forged }),
          ),
        ).toMatch(/tenant_fk/);
      }
    },
    getShipment: async () => {
      expect(await repos.shipmentsRepo.getShipment(b.scope, aShipmentId)).toBeNull();
      expect((await repos.shipmentsRepo.getShipment(a.scope, aShipmentId))?.id).toBe(aShipmentId);
    },
    getShipmentByRef: async () => {
      // Both tenants can hold the same ref; each sees only its own.
      const sameRef = await repos.shipmentsRepo.createShipment(b.scope, {
        ref: aShipmentRef,
        mode: 'sea_fcl',
        direction: 'import',
      });
      expect((await repos.shipmentsRepo.getShipmentByRef(b.scope, aShipmentRef))?.id).toBe(sameRef.id);
      expect((await repos.shipmentsRepo.getShipmentByRef(a.scope, aShipmentRef))?.id).toBe(aShipmentId);
    },
    listShipments: async () =>
      expect((await repos.shipmentsRepo.listShipments(b.scope)).map((s) => s.id)).not.toContain(aShipmentId),
    activityPage: async () =>
      expect(await repos.shipmentsRepo.activityPage(b.scope, aShipmentId, 1)).toEqual({
        events: [],
        total: 0,
      }),
    addNote: async () => {
      // The shipment belongs to tenant A: tenant B's note never reaches its timeline.
      await repos.shipmentsRepo
        .addNote(b.scope, {
          shipmentId: aShipmentId,
          body: 'x',
          userId: b.owner.id,
          userName: 'B',
          now: new Date(),
        })
        .catch(() => null);
      const { events } = await repos.shipmentsRepo.activityPage(a.scope, aShipmentId, 1);
      expect(events.some((e) => e.kind === 'note')).toBe(false);
    },
    listShipmentEvents: async () =>
      expect(await repos.shipmentsRepo.listShipmentEvents(b.scope, aShipmentId)).toEqual([]),
    normalizeRef: async () => expect(repos.shipmentsRepo.normalizeRef('msku 482193-0')).toBe('MSKU4821930'),
    SHIPMENT_SEQUENCE_START: async () => expect(repos.shipmentsRepo.SHIPMENT_SEQUENCE_START).toBe(10001),
    ACTIVITY_PAGE_SIZE: async () => expect(repos.shipmentsRepo.ACTIVITY_PAGE_SIZE).toBe(100),
  },
  notificationsRepo: {
    listNotifications: async () => {
      expect(await repos.notificationsRepo.listNotifications(b.scope, aStaffId)).toEqual([]);
      expect((await repos.notificationsRepo.listNotifications(a.scope, aStaffId)).map((n) => n.id)).toContain(
        aNotificationId,
      );
    },
    unreadByKind: async () => {
      expect(await repos.notificationsRepo.unreadByKind(b.scope, aStaffId)).toEqual([]);
      const [mine] = await unwrap(db)
        .select({ kind: notifications.kind, readAt: notifications.readAt })
        .from(notifications)
        .where(eq(notifications.id, aNotificationId));
      if (!mine!.readAt)
        expect((await repos.notificationsRepo.unreadByKind(a.scope, aStaffId)).map((r) => r.kind)).toContain(
          mine!.kind,
        );
    },
    sentSince: async () => {
      const [mine] = await unwrap(db)
        .select({ kind: notifications.kind, link: notifications.link })
        .from(notifications)
        .where(eq(notifications.id, aNotificationId));
      const notice = { kind: mine!.kind, link: mine!.link ?? '', since: new Date(0) };
      expect(await repos.notificationsRepo.sentSince(a.scope, notice)).toBe(true);
      expect(await repos.notificationsRepo.sentSince(b.scope, notice)).toBe(false);
    },
    countUnreadNotifications: async () =>
      expect(await repos.notificationsRepo.countUnreadNotifications(b.scope, aStaffId)).toBe(0),
    markAllNotificationsRead: async () => {
      await repos.notificationsRepo.markAllNotificationsRead(b.scope, aStaffId, new Date());
      const row = await unwrap(db)
        .select({ readAt: notifications.readAt })
        .from(notifications)
        .where(eq(notifications.id, aNotificationId));
      expect(row[0]?.readAt).toBeNull();
    },
  },
  shipmentViewsRepo: {
    PAGE_SIZE: async () => expect(repos.shipmentViewsRepo.PAGE_SIZE).toBe(10),
    modeFamily: async () => expect(repos.shipmentViewsRepo.modeFamily('sea_lcl')).toBe('sea'),
    compareRows: async () => expect(typeof repos.shipmentViewsRepo.compareRows).toBe('function'),
    listRows: async () => {
      const ofB = await repos.shipmentViewsRepo.listRows(b.scope, { now: new Date(), timeZone: TZ });
      expect(ofB.rows.map((r) => r.id)).not.toContain(aShipmentId);
      const ofA = await repos.shipmentViewsRepo.listRows(a.scope, {
        now: new Date(),
        timeZone: TZ,
        pageSize: 100,
      });
      const mine = ofA.rows.find((r) => r.id === aShipmentId);
      expect(mine?.documents).toEqual({ received: 1, required: 1 });
      expect(mine?.state.label).toBe('Mismatch');
    },
    allRows: async () =>
      expect(
        (await repos.shipmentViewsRepo.allRows(b.scope, { now: new Date(), timeZone: TZ })).map((r) => r.id),
      ).not.toContain(aShipmentId),
    rowsOf: async () => {
      const options = { now: new Date(), timeZone: TZ };
      expect(await repos.shipmentViewsRepo.rowsOf(b.scope, [aShipmentId], options)).toEqual([]);
      expect(
        (await repos.shipmentViewsRepo.rowsOf(a.scope, [aShipmentId], options)).map((r) => r.id),
      ).toEqual([aShipmentId]);
    },
    statesOf: async () => {
      const options = { now: new Date(), timeZone: TZ };
      expect((await repos.shipmentViewsRepo.statesOf(b.scope, [aShipmentId], options)).size).toBe(0);
      const ofA = await repos.shipmentViewsRepo.statesOf(a.scope, [aShipmentId], options);
      expect(ofA.get(aShipmentId)?.label).toBe('Mismatch');
    },
    needingAttention: async () => {
      expect(
        (await repos.shipmentViewsRepo.needingAttention(b.scope, { now: new Date(), timeZone: TZ })).map(
          (r) => r.id,
        ),
      ).not.toContain(aShipmentId);
      expect(
        (await repos.shipmentViewsRepo.needingAttention(a.scope, { now: new Date(), timeZone: TZ })).map(
          (r) => r.id,
        ),
      ).toContain(aShipmentId);
    },
    kpis: async () => {
      const ofB = await repos.shipmentViewsRepo.kpis(b.scope, { now: new Date(), timeZone: TZ });
      const ofA = await repos.shipmentViewsRepo.kpis(a.scope, { now: new Date(), timeZone: TZ });
      expect(ofA.active - ofB.active).not.toBe(0);
      expect(ofB.documentsCompletePercent).toBeNull();
      expect(ofA.documentsCompletePercent).toBe(100);
    },
    activeCount: async () => {
      const ofB = await repos.shipmentViewsRepo.activeCount(b.scope);
      const ofA = await repos.shipmentViewsRepo.activeCount(a.scope);
      const kpisOfA = await repos.shipmentViewsRepo.kpis(a.scope, { now: new Date(), timeZone: TZ });
      expect(ofA).toBe(kpisOfA.active);
      expect(ofA - ofB).not.toBe(0);
    },
    viewCounts: async () => {
      const ofB = await repos.shipmentViewsRepo.viewCounts(b.scope, { now: new Date(), timeZone: TZ });
      const ofA = await repos.shipmentViewsRepo.viewCounts(a.scope, { now: new Date(), timeZone: TZ });
      expect(ofA.active).toBe(await repos.shipmentViewsRepo.activeCount(a.scope));
      expect(ofB.active).toBe(await repos.shipmentViewsRepo.activeCount(b.scope));
      expect(ofA.active - ofB.active).not.toBe(0);
    },
    customerOptions: async () =>
      expect((await repos.shipmentViewsRepo.customerOptions(b.scope)).map((o) => o.id)).not.toContain(aOrgId),
    detail: async () => {
      // B may hold its own shipment with the same ref (see getShipmentByRef); never A's.
      const ofB = await repos.shipmentViewsRepo.detail(b.scope, aShipmentRef, {
        now: new Date(),
        timeZone: TZ,
      });
      expect(ofB === null || (ofB.shipment.id !== aShipmentId && ofB.pendingApprovals.length === 0)).toBe(
        true,
      );
      const mine = await repos.shipmentViewsRepo.detail(a.scope, aShipmentRef, {
        now: new Date(),
        timeZone: TZ,
      });
      expect(mine?.shipment.id).toBe(aShipmentId);
      expect(mine?.pendingApprovals.map((p) => p.title)).toEqual(['A only']);
    },
  },
  filesRepo: {
    filesOfMessage: async () => {
      const [conn] = await unwrap(db)
        .insert(connections)
        .values({ tenantId: a.id, kind: 'demo_email', status: 'connected', displayName: 'A files' })
        .returning({ id: connections.id });
      const [m] = await unwrap(db)
        .insert(messages)
        .values({
          tenantId: a.id,
          connectionId: conn!.id,
          channel: 'email',
          direction: 'inbound',
          externalId: `fm-${crypto.randomUUID()}`,
        })
        .returning({ id: messages.id });
      await unwrap(db)
        .insert(files)
        .values({
          tenantId: a.id,
          storageKey: `a/${crypto.randomUUID()}.xlsx`,
          filename: 'rates.xlsx',
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          sizeBytes: 10,
          sha256: crypto.randomUUID(),
          source: 'email_attachment',
          messageId: m!.id,
        });
      expect(await repos.filesRepo.filesOfMessage(b.scope, m!.id)).toEqual([]);
      expect(await repos.filesRepo.filesOfMessage(a.scope, m!.id)).toHaveLength(1);
    },
    emailedRateSheets: async () => {
      const [f] = await unwrap(db)
        .insert(files)
        .values({
          tenantId: a.id,
          storageKey: `a/${crypto.randomUUID()}.xlsx`,
          filename: 'A emailed rates.xlsx',
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          sizeBytes: 10,
          sha256: crypto.randomUUID(),
          source: 'email_attachment',
        })
        .returning({ id: files.id });
      await unwrap(db).insert(documents).values({ tenantId: a.id, fileId: f!.id, docType: 'rate_sheet' });
      expect((await repos.filesRepo.emailedRateSheets(b.scope)).map((r) => r.fileId)).not.toContain(f!.id);
      expect((await repos.filesRepo.emailedRateSheets(a.scope)).map((r) => r.fileId)).toContain(f!.id);
    },
    getFile: async () => {
      expect(await repos.filesRepo.getFile(b.scope, aFileId)).toBeNull();
      expect((await repos.filesRepo.getFile(a.scope, aFileId))?.filename).toBe('a.pdf');
    },
    createGenerated: async () => {
      const id = await repos.filesRepo.createGenerated(b.scope, {
        storageKey: `generated/${b.id}/${newTraceId()}.pdf`,
        filename: 'b-statement.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 1,
        sha256: newTraceId(),
      });
      expect(await repos.filesRepo.getFile(a.scope, id)).toBeNull();
      expect((await repos.filesRepo.getFile(b.scope, id))?.filename).toBe('b-statement.pdf');
    },
    createUpload: async () => {
      const id = await repos.filesRepo.createUpload(b.scope, {
        storageKey: `test/${b.id}/${newTraceId()}.pdf`,
        filename: 'b.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 1,
        sha256: newTraceId(),
      });
      expect(await repos.filesRepo.getFile(a.scope, id)).toBeNull();
      expect((await repos.filesRepo.getFile(b.scope, id))?.filename).toBe('b.pdf');
    },
  },
  aiCallsRepo: {
    recordAiCall: async () => {
      const id = await repos.aiCallsRepo.recordAiCall(b.scope, aiRecord(newTraceId()));
      const [row] = await unwrap(db).select().from(aiCalls).where(eq(aiCalls.id, id));
      expect(row?.tenantId).toBe(b.id);
    },
    recordSystemAiCall: async () => {
      const id = await repos.aiCallsRepo.recordSystemAiCall(asSystem(db), aiRecord(newTraceId()));
      const [row] = await unwrap(db).select().from(aiCalls).where(eq(aiCalls.id, id));
      expect(row?.tenantId).toBeNull();
      expect(await repos.aiCallsRepo.getAiCall(a.scope, id)).toBeNull();
    },
    spendSince: async () => {
      const since = new Date(Date.now() - 3_600_000);
      const ofA = await repos.aiCallsRepo.spendSince(a.scope, since);
      expect(ofA).toBeGreaterThanOrEqual(0.5);
      // B's own calls only (recordAiCall's case may have added one).
      const ofB = await repos.aiCallsRepo.spendSince(b.scope, since);
      const [own] = await unwrap(db)
        .select({ usd: sql<string>`coalesce(sum(${aiCalls.costUsd}), 0)` })
        .from(aiCalls)
        .where(eq(aiCalls.tenantId, b.id));
      expect(ofB).toBe(Number(own!.usd));
    },
    liveCallsSince: async () => {
      const since = new Date(Date.now() - 3_600_000);
      await unwrap(db)
        .insert(aiCalls)
        .values({ ...aiRecord(newTraceId()), tenantId: a.id, provider: 'gemini' });
      // Each tenant counts only its own live calls.
      const own = async (tenantId: string) => {
        const [row] = await unwrap(db)
          .select({ n: sql<number>`count(*)::int` })
          .from(aiCalls)
          .where(
            and(
              eq(aiCalls.tenantId, tenantId),
              gte(aiCalls.createdAt, since),
              sql`${aiCalls.provider} not like 'fake%'`,
              sql`${aiCalls.errorKind} is distinct from 'budget_hold'`,
            ),
          );
        return row!.n;
      };
      const ofA = await repos.aiCallsRepo.liveCallsSince(a.scope, since);
      expect(ofA).toBeGreaterThanOrEqual(1);
      expect(ofA).toBe(await own(a.id));
      expect(await repos.aiCallsRepo.liveCallsSince(b.scope, since)).toBe(await own(b.id));
    },
    getAiCall: async () => {
      expect(await repos.aiCallsRepo.getAiCall(b.scope, aAiCallId)).toBeNull();
      expect((await repos.aiCallsRepo.getAiCall(a.scope, aAiCallId))?.id).toBe(aAiCallId);
    },
  },
  memoryRepo: {
    rulesOf: async () => {
      const id = await aConfirmedRule();
      expect((await repos.memoryRepo.rulesOf(b.scope, 'pricing_officer')).some((r) => r.id === id)).toBe(
        false,
      );
      expect((await repos.memoryRepo.rulesOf(a.scope, 'pricing_officer')).some((r) => r.id === id)).toBe(
        true,
      );
    },
    exampleCount: async () => {
      await unwrap(db).insert(memoryItems).values({
        tenantId: a.id,
        crewRoleKey: 'chief_of_staff',
        promptKey: 'brief.write',
        kind: 'example',
        title: 'A example',
      });
      expect(await repos.memoryRepo.exampleCount(b.scope, 'chief_of_staff')).toBe(0);
      expect(await repos.memoryRepo.exampleCount(a.scope, 'chief_of_staff')).toBeGreaterThan(0);
    },
    setRuleActive: async () => {
      const id = await aConfirmedRule();
      expect(
        await repos.memoryRepo.setRuleActive(b.scope, { id, active: false, now: new Date() }),
      ).toBeNull();
      expect((await repos.memoryRepo.getMemoryItem(a.scope, id))?.active).toBe(true);
    },
    codeRulesFor: async () => {
      const id = await aConfirmedRule();
      const args = { crewRoleKey: 'pricing_officer' as const, organizationId: null };
      expect((await repos.memoryRepo.codeRulesFor(b.scope, args)).some((r) => r.id === id)).toBe(false);
      expect((await repos.memoryRepo.codeRulesFor(a.scope, args)).some((r) => r.id === id)).toBe(true);
    },
    memoryForPrompt: async () => {
      const args = {
        promptKey: 'message.classify',
        crewRoleKey: 'operations_coordinator' as const,
        scope: {},
        maxRules: 10,
        maxExamples: 10,
      };
      expect(await repos.memoryRepo.memoryForPrompt(b.scope, args)).toEqual({ rules: [], examples: [] });
      expect((await repos.memoryRepo.memoryForPrompt(a.scope, args)).rules).toEqual([
        { id: aMemoryId, instruction: 'A only' },
      ]);
    },
    markMemoryUsed: async () => {
      await repos.memoryRepo.markMemoryUsed(b.scope, [aMemoryId], new Date());
      const [row] = await unwrap(db).select().from(memoryItems).where(eq(memoryItems.id, aMemoryId));
      expect(row?.useCount).toBe(0);
    },
    correctionsSince: async () => {
      const id = await aCorrection();
      expect((await repos.memoryRepo.correctionsSince(b.scope, new Date(0))).some((c) => c.id === id)).toBe(
        false,
      );
      expect((await repos.memoryRepo.correctionsSince(a.scope, new Date(0))).some((c) => c.id === id)).toBe(
        true,
      );
    },
    quietGroups: async () => {
      await aProposal();
      expect(
        (await repos.memoryRepo.quietGroups(b.scope, new Date())).has('sales_coordinator|followup.draft|'),
      ).toBe(false);
    },
    proposeRule: async () => {
      const id = await repos.memoryRepo.proposeRule(b.scope, {
        crewRoleKey: 'sales_coordinator',
        promptKey: 'followup.draft',
        organizationId: null,
        instruction: 'B only',
        evidence: '3 of 4',
        correctionIds: [],
        signature: [],
        now: new Date(),
      });
      expect(await repos.memoryRepo.getMemoryItem(a.scope, id)).toBeNull();
    },
    markNoRule: async () => {
      await repos.memoryRepo.markNoRule(b.scope, {
        crewRoleKey: 'chief_of_staff',
        promptKey: 'brief.write',
        organizationId: null,
        reason: 'B',
        now: new Date(),
      });
      expect(
        (await repos.memoryRepo.quietGroups(a.scope, new Date())).has('chief_of_staff|brief.write|'),
      ).toBe(false);
    },
    proposals: async () => {
      const id = await aProposal();
      expect((await repos.memoryRepo.proposals(b.scope)).some((p) => p.id === id)).toBe(false);
      expect((await repos.memoryRepo.proposals(a.scope)).some((p) => p.id === id)).toBe(true);
    },
    confirmProposal: async () => {
      const id = await aProposal();
      expect(
        await repos.memoryRepo.confirmProposal(b.scope, {
          id,
          userId: b.owner.id,
          instruction: 'B',
          now: new Date(),
        }),
      ).toBe(false);
    },
    dismissProposal: async () => {
      const id = await aProposal();
      expect(await repos.memoryRepo.dismissProposal(b.scope, { id, now: new Date() })).toBe(false);
      expect((await repos.memoryRepo.getMemoryItem(a.scope, id))?.dismissedAt).toBeNull();
    },
    getMemoryItem: async () => {
      expect(await repos.memoryRepo.getMemoryItem(b.scope, aMemoryId)).toBeNull();
      expect((await repos.memoryRepo.getMemoryItem(a.scope, aMemoryId))?.id).toBe(aMemoryId);
    },
  },
  quotesRepo: {
    quoteAwaitingAnswer: async () => {
      const [conn] = await unwrap(db)
        .insert(connections)
        .values({ tenantId: a.id, kind: 'demo_email', status: 'connected', displayName: 'A ask' })
        .returning({ id: connections.id });
      const thread = `thread-${crypto.randomUUID()}`;
      const [m] = await unwrap(db)
        .insert(messages)
        .values({
          tenantId: a.id,
          connectionId: conn!.id,
          channel: 'email',
          direction: 'inbound',
          externalId: `ask-${crypto.randomUUID()}`,
          threadId: thread,
        })
        .returning({ id: messages.id });
      const [q] = await unwrap(db)
        .insert(quotes)
        .values({
          tenantId: a.id,
          number: `Q-AA-${crypto.randomUUID().slice(0, 6)}`,
          requestMessageId: m!.id,
          status: 'draft',
          currency: 'AED',
        })
        .returning({ id: quotes.id });
      await unwrap(db)
        .insert(approvals)
        .values({
          tenantId: a.id,
          crewRoleKey: 'pricing_officer',
          kind: 'send_email',
          title: 'Ask',
          status: 'executed',
          payload: {},
          originalPayload: {},
          evidence: { missing: ['incoterm'] },
          subjectType: 'quote',
          subjectId: q!.id,
          idempotencyKey: crypto.randomUUID(),
          traceId: newTraceId(),
        });
      const input = { threadId: thread, fromAddress: null, organizationId: null, now: new Date() };
      expect(await repos.quotesRepo.quoteAwaitingAnswer(b.scope, input)).toBeNull();
      expect((await repos.quotesRepo.quoteAwaitingAnswer(a.scope, input))?.id).toBe(q!.id);
    },
    openRevisionOf: async () => {
      const [parent] = await unwrap(db)
        .insert(quotes)
        .values({ tenantId: a.id, number: `Q-P${crypto.randomUUID().slice(0, 6)}`, sourceChannel: 'email' })
        .returning({ id: quotes.id });
      await unwrap(db)
        .insert(quotes)
        .values({
          tenantId: a.id,
          number: `Q-R${crypto.randomUUID().slice(0, 6)}`,
          sourceChannel: 'email',
          parentQuoteId: parent!.id,
          status: 'draft',
        });
      expect(await repos.quotesRepo.openRevisionOf(a.scope, parent!.id)).not.toBeNull();
      expect(await repos.quotesRepo.openRevisionOf(b.scope, parent!.id)).toBeNull();
    },
    latestRevisionsOf: async () => {
      const [parent] = await unwrap(db)
        .insert(quotes)
        .values({ tenantId: a.id, number: `Q-P${crypto.randomUUID().slice(0, 6)}`, sourceChannel: 'email' })
        .returning({ id: quotes.id });
      await unwrap(db)
        .insert(quotes)
        .values({
          tenantId: a.id,
          number: `Q-R${crypto.randomUUID().slice(0, 6)}`,
          sourceChannel: 'email',
          parentQuoteId: parent!.id,
          status: 'sent',
        });
      expect((await repos.quotesRepo.latestRevisionsOf(a.scope, [parent!.id])).has(parent!.id)).toBe(true);
      expect((await repos.quotesRepo.latestRevisionsOf(b.scope, [parent!.id])).size).toBe(0);
    },
    quotesForMessage: async () =>
      expect(await repos.quotesRepo.quotesForMessage(b.scope, crypto.randomUUID())).toEqual([]),
    earlierSameLane: async () =>
      expect(
        await repos.quotesRepo.earlierSameLane(b.scope, {
          customerId: aOrgId,
          mode: 'air',
          originCode: 'AEDXB',
          destinationCode: 'DEFRA',
          since: new Date(0),
          today: '2000-01-01',
          excludeId: crypto.randomUUID(),
        }),
      ).toBeNull(),
    latestQuoteByShipment: async () => {
      const [q] = await unwrap(db)
        .insert(quotes)
        .values({
          tenantId: a.id,
          shipmentId: aShipmentId,
          number: `QN-${crypto.randomUUID().slice(0, 6)}`,
          status: 'needs_rates',
        })
        .returning({ id: quotes.id, number: quotes.number });
      expect((await repos.quotesRepo.latestQuoteByShipment(b.scope, [aShipmentId])).size).toBe(0);
      expect((await repos.quotesRepo.latestQuoteByShipment(a.scope, [aShipmentId])).get(aShipmentId)).toEqual(
        q,
      );
    },
    claimForPricing: async () => {
      const [q] = await unwrap(db)
        .insert(quotes)
        .values({ tenantId: a.id, number: `QC-${crypto.randomUUID().slice(0, 6)}`, status: 'needs_rates' })
        .returning({ id: quotes.id });
      expect(await repos.quotesRepo.claimForPricing(b.scope, q!.id, new Date())).toBe(false);
      const [row] = await unwrap(db)
        .select({ status: quotes.status })
        .from(quotes)
        .where(eq(quotes.id, q!.id));
      expect(row!.status).toBe('needs_rates');
    },
    quoteActivity: async () => {
      const [q] = await unwrap(db)
        .insert(quotes)
        .values({ tenantId: a.id, number: `QA-${crypto.randomUUID().slice(0, 6)}`, status: 'sent' })
        .returning({ id: quotes.id });
      await unwrap(db).insert(approvals).values({
        tenantId: a.id,
        crewRoleKey: 'pricing_officer',
        kind: 'send_quote',
        title: 'A draft',
        // Not pending, so it stays out of the pending-list cases.
        status: 'rejected',
        payload: {},
        originalPayload: {},
        subjectType: 'quote',
        subjectId: q!.id,
        idempotencyKey: crypto.randomUUID(),
        traceId: newTraceId(),
      });
      expect((await repos.quotesRepo.quoteActivity(b.scope, q!.id, null)).decisions).toEqual([]);
      expect((await repos.quotesRepo.quoteActivity(a.scope, q!.id, null)).decisions).toHaveLength(1);
    },
    recordOutcome: async () => {
      const [q] = await unwrap(db)
        .insert(quotes)
        .values({ tenantId: a.id, number: `QO-${crypto.randomUUID().slice(0, 6)}`, status: 'sent' })
        .returning({ id: quotes.id });
      const input = {
        outcome: 'lost' as const,
        reason: 'price',
        selectedOptionIndex: null,
        shipmentId: null,
        now: new Date(),
      };
      expect(await repos.quotesRepo.recordOutcome(b.scope, q!.id, input)).toEqual({
        ok: false,
        reason: 'not_found',
      });
      const [row] = await unwrap(db)
        .select({ status: quotes.status })
        .from(quotes)
        .where(eq(quotes.id, q!.id));
      expect(row!.status).toBe('sent');
    },
    createManualRequest: async () => {
      const [conn] = await unwrap(db)
        .insert(connections)
        .values({ tenantId: a.id, kind: 'demo_email', status: 'connected', displayName: 'A manual' })
        .returning({ id: connections.id });
      await unwrap(db)
        .insert(mailboxes)
        .values({ tenantId: a.id, connectionId: conn!.id, address: 'quotes@a.example', purpose: 'quotes' });
      const [bOrg] = await unwrap(db)
        .insert(organizations)
        .values({ tenantId: b.id, name: 'B buyer', nameNormalized: 'b buyer', kind: 'customer' })
        .returning({ id: organizations.id });
      const request = {
        requestKey: crypto.randomUUID(),
        organizationId: bOrg!.id,
        contactId: null,
        fromName: null,
        fromAddress: null,
        subject: 'Rate request',
        bodyText: 'Air from Dubai to London',
        now: new Date(),
      };
      // B never writes into A's mailbox: it sends from its own, or not at all.
      const made = await repos.quotesRepo.createManualRequest(b.scope, request);
      if (made) {
        const [m] = await unwrap(db)
          .select({ tenantId: messages.tenantId })
          .from(messages)
          .where(eq(messages.id, made.messageId));
        expect(m!.tenantId).toBe(b.id);
      }
      // A cannot attach its request to B's customer.
      expect(await dbErrorText(repos.quotesRepo.createManualRequest(a.scope, request))).toMatch(
        /foreign key/,
      );
    },
    quoteForMessage: async () => {
      const [conn] = await unwrap(db)
        .insert(connections)
        .values({ tenantId: a.id, kind: 'demo_email', status: 'connected', displayName: 'A q' })
        .returning({ id: connections.id });
      const [m] = await unwrap(db)
        .insert(messages)
        .values({
          tenantId: a.id,
          connectionId: conn!.id,
          channel: 'email',
          direction: 'inbound',
          externalId: `qm-${crypto.randomUUID()}`,
        })
        .returning({ id: messages.id });
      await unwrap(db)
        .insert(quotes)
        .values({
          tenantId: a.id,
          number: `Q-M-${crypto.randomUUID().slice(0, 6)}`,
          requestMessageId: m!.id,
        });
      expect(await repos.quotesRepo.quoteForMessage(b.scope, m!.id)).toBeNull();
      expect(await repos.quotesRepo.quoteForMessage(a.scope, m!.id)).not.toBeNull();
    },
    createQuote: async () => {
      const q = await repos.quotesRepo.createQuote(b.scope, {
        customerId: null,
        contactId: null,
        requestMessageId: null,
        requestReceivedAt: null,
        shipmentId: null,
        sourceChannel: 'manual',
        currency: 'AED',
        now: new Date(),
      });
      expect(await repos.quotesRepo.getQuoteDetail(a.scope, q.id)).toBeNull();
      // B cannot make a quote for A's customer (composite foreign key).
      await expect(
        repos.quotesRepo.createQuote(b.scope, {
          customerId: aOrgId,
          contactId: null,
          requestMessageId: null,
          requestReceivedAt: null,
          shipmentId: null,
          sourceChannel: 'manual',
          currency: 'AED',
          now: new Date(),
        }),
      ).rejects.toThrow();
    },
    saveQuoteRequest: async () => {
      const [q] = await unwrap(db)
        .insert(quotes)
        .values({ tenantId: a.id, number: `Q-R-${crypto.randomUUID().slice(0, 6)}` })
        .returning({ id: quotes.id });
      await repos.quotesRepo.saveQuoteRequest(b.scope, q!.id, {
        mode: 'air',
        direction: 'export',
        originCode: 'XXXXX',
        originName: null,
        destinationCode: null,
        destinationName: null,
        cargo: {},
        extractedEvidence: {},
        status: 'pricing',
        now: new Date(),
      });
      expect((await repos.quotesRepo.getQuoteDetail(a.scope, q!.id))?.originCode).toBeNull();
    },
    saveQuotePricing: async () => {
      const [q] = await unwrap(db)
        .insert(quotes)
        .values({ tenantId: a.id, number: `Q-P-${crypto.randomUUID().slice(0, 6)}` })
        .returning({ id: quotes.id });
      await repos.quotesRepo.saveQuotePricing(b.scope, q!.id, {
        options: [{ x: 1 }],
        chargeableWeightKg: 1,
        validUntil: null,
        status: 'draft',
        now: new Date(),
      });
      expect((await repos.quotesRepo.getQuoteDetail(a.scope, q!.id))?.options).toEqual([]);
    },
    setQuoteStatus: async () => {
      const [q] = await unwrap(db)
        .insert(quotes)
        .values({ tenantId: a.id, number: `Q-S-${crypto.randomUUID().slice(0, 6)}` })
        .returning({ id: quotes.id });
      await repos.quotesRepo.setQuoteStatus(b.scope, q!.id, { status: 'cancelled', now: new Date() });
      expect((await repos.quotesRepo.getQuoteDetail(a.scope, q!.id))?.status).toBe('extracting');
    },
    replaceQuoteChecks: async () => {
      const [q] = await unwrap(db)
        .insert(quotes)
        .values({ tenantId: a.id, number: `Q-C-${crypto.randomUUID().slice(0, 6)}` })
        .returning({ id: quotes.id });
      await repos.quotesRepo.replaceQuoteChecks(a.scope, q!.id, [
        { kind: 'quote_rules', field: 'validity', result: 'pass', message: 'A check' },
      ]);
      await repos.quotesRepo.replaceQuoteChecks(b.scope, q!.id, []);
      expect(await repos.quotesRepo.checksFor(a.scope, 'quote', q!.id)).toHaveLength(1);
      expect(await repos.quotesRepo.checksFor(b.scope, 'quote', q!.id)).toEqual([]);
    },
    recordQuoteDrafted: async () => {
      // B cannot add an event to A's shipment (composite foreign key).
      const [s] = await unwrap(db)
        .select({ id: shipments.id })
        .from(shipments)
        .where(eq(shipments.tenantId, a.id))
        .limit(1);
      if (!s) return;
      await expect(
        repos.quotesRepo.recordQuoteDrafted(b.scope, {
          shipmentId: s.id,
          approvalId: crypto.randomUUID(),
          title: 'x',
          now: new Date(),
        }),
      ).rejects.toThrow();
    },
    getQuoteDetail: async () => {
      const [q] = await unwrap(db)
        .insert(quotes)
        .values({ tenantId: a.id, number: `Q-ISO-${a.id.slice(0, 4)}`, sourceChannel: 'email' })
        .returning({ id: quotes.id });
      expect(await repos.quotesRepo.getQuoteDetail(b.scope, q!.id)).toBeNull();
      expect((await repos.quotesRepo.getQuoteDetail(a.scope, q!.id))?.number).toBe(
        `Q-ISO-${a.id.slice(0, 4)}`,
      );
    },
    customerQuoteStats: async () => {
      const stats = await repos.quotesRepo.customerQuoteStats(b.scope, aOrgId, {
        now: new Date(),
        timeZone: TZ,
      });
      expect(stats).toEqual({ quotesThisYear: 0, won: 0, wonPercent: null, usuallyPicks: 'no_history' });
    },
    checksFor: async () => {
      expect(await repos.quotesRepo.checksFor(b.scope, 'shipment', aShipmentId)).toEqual([]);
      expect((await repos.quotesRepo.checksFor(a.scope, 'shipment', aShipmentId)).length).toBeGreaterThan(0);
    },
  },
  documentsRepo: {
    documentPage: async () => {
      const [req] = await unwrap(db)
        .select({ id: documentRequirements.id })
        .from(documentRequirements)
        .where(eq(documentRequirements.shipmentId, aShipmentId))
        .limit(1);
      expect(await repos.documentsRepo.documentPage(b.scope, aShipmentId, req!.id)).toBeNull();
      expect((await repos.documentsRepo.documentPage(a.scope, aShipmentId, req!.id))?.requirement?.id).toBe(
        req!.id,
      );
    },
    verifyDocument: async () => {
      const id = await aDocument();
      await unwrap(db)
        .update(documents)
        .set({ shipmentId: aShipmentId, status: 'extracted' })
        .where(eq(documents.id, id));
      const input = {
        shipmentId: aShipmentId,
        documentId: id,
        userId: b.owner.id,
        userName: 'B',
        now: new Date(),
      };
      expect(await repos.documentsRepo.verifyDocument(b.scope, input)).toBe(false);
      const [row] = await unwrap(db)
        .select({ status: documents.status })
        .from(documents)
        .where(eq(documents.id, id));
      expect(row!.status).toBe('extracted');
    },
    waiveRequirement: async () => {
      const [req] = await unwrap(db)
        .insert(documentRequirements)
        .values({
          tenantId: a.id,
          shipmentId: aShipmentId,
          docType: 'packing_list',
          label: 'Packing list',
          requiredForStage: 'customs',
          status: 'missing',
        })
        .returning({ id: documentRequirements.id });
      expect(
        await repos.documentsRepo.waiveRequirement(b.scope, {
          shipmentId: aShipmentId,
          requirementId: req!.id,
          reason: 'x',
          userId: b.owner.id,
          userName: 'B',
          now: new Date(),
        }),
      ).toBe(false);
      const [row] = await unwrap(db)
        .select({ status: documentRequirements.status })
        .from(documentRequirements)
        .where(eq(documentRequirements.id, req!.id));
      expect(row!.status).toBe('missing');
    },
    fileForExtraction: async () => {
      expect(await repos.documentsRepo.fileForExtraction(b.scope, aFileId)).toBeNull();
      expect((await repos.documentsRepo.fileForExtraction(a.scope, aFileId))?.file.id).toBe(aFileId);
    },
    documentsOfFile: async () => {
      await aDocument();
      expect(await repos.documentsRepo.documentsOfFile(b.scope, aFileId)).toEqual([]);
      expect((await repos.documentsRepo.documentsOfFile(a.scope, aFileId)).length).toBeGreaterThan(0);
    },
    earlierCopy: async () => {
      await aDocument();
      const probe = { fileId: crypto.randomUUID(), sha256: 'x' };
      expect(await repos.documentsRepo.earlierCopy(b.scope, probe)).toEqual([]);
      expect((await repos.documentsRepo.earlierCopy(a.scope, probe)).length).toBeGreaterThan(0);
    },
    setPageCount: async () => {
      await repos.documentsRepo.setPageCount(b.scope, aFileId, 99);
      const [f] = await unwrap(db)
        .select({ pageCount: files.pageCount })
        .from(files)
        .where(eq(files.id, aFileId));
      expect(f!.pageCount).not.toBe(99);
    },
    createDocuments: async () => {
      // B cannot put a document on A's file (composite foreign key).
      await expect(
        repos.documentsRepo.createDocuments(b.scope, {
          fileId: aFileId,
          messageId: null,
          shipmentId: null,
          segments: [{ docType: 'other', docTypeConfidence: 1, isDraft: false, pageStart: 90, pageEnd: 90 }],
        }),
      ).rejects.toThrow();
    },
    startExtraction: async () => {
      const id = await aDocument();
      expect(await repos.documentsRepo.startExtraction(b.scope, id)).toBe(false);
      expect(await repos.documentsRepo.startExtraction(a.scope, id)).toBe(true);
    },
    saveExtraction: async () => {
      const id = await aDocument();
      await repos.documentsRepo.saveExtraction(b.scope, id, {
        extracted: { x: 1 },
        overallConfidence: 1,
        status: 'extracted',
        aiCallId: null,
        schemaVersion: 1,
        now: new Date(),
      });
      expect((await repos.documentsRepo.getDocument(a.scope, id))?.extracted).toBeNull();
    },
    markFailed: async () => {
      const id = await aDocument();
      await repos.documentsRepo.markFailed(b.scope, id, 'x');
      expect((await repos.documentsRepo.getDocument(a.scope, id))?.status).toBe('received');
    },
    saveFieldLocations: async () => {
      const id = await aDocument();
      const box = {
        page: 1,
        box: [0.1, 0.1, 0.2, 0.2] as [number, number, number, number],
        source: 'text_layer' as const,
        confidence: 1,
      };
      await repos.documentsRepo.saveFieldLocations(b.scope, id, { x: box });
      expect((await repos.documentsRepo.getDocument(a.scope, id))?.fieldLocations).toEqual({});
      await repos.documentsRepo.saveFieldLocations(a.scope, id, { x: box });
      expect((await repos.documentsRepo.getDocument(a.scope, id))?.fieldLocations).toEqual({ x: box });
    },
    getDocument: async () => {
      const id = await aDocument();
      expect(await repos.documentsRepo.getDocument(b.scope, id)).toBeNull();
      expect((await repos.documentsRepo.getDocument(a.scope, id))?.id).toBe(id);
    },
    attachToShipment: async () => {
      const id = await aDocument();
      expect(
        await repos.documentsRepo.attachToShipment(b.scope, {
          documentId: id,
          shipmentId: aShipmentId,
          now: new Date(),
        }),
      ).toEqual({ attached: false, requirementId: null, supersededId: null });
      expect((await repos.documentsRepo.getDocument(a.scope, id))?.shipmentId).toBeNull();
    },
    latestDocuments: async () => {
      const id = await aDocument();
      await unwrap(db)
        .update(documents)
        .set({ shipmentId: aShipmentId, status: 'extracted', docType: 'packing_list' })
        .where(eq(documents.id, id));
      expect(await repos.documentsRepo.latestDocuments(b.scope, aShipmentId)).toEqual([]);
      expect((await repos.documentsRepo.latestDocuments(a.scope, aShipmentId)).map((d) => d.id)).toContain(
        id,
      );
    },
    saveCrossCheck: async () => {
      const saved = await repos.documentsRepo.saveCrossCheck(b.scope, {
        shipmentId: aShipmentId,
        results: [],
        now: new Date(),
      });
      expect(saved.openFails).toEqual([]);
      // A's open cross-check row was not dismissed by B's empty run.
      expect((await repos.documentsRepo.crossCheckRows(a.scope, aShipmentId)).length).toBeGreaterThan(0);
    },
    crossCheckRows: async () => {
      expect(await repos.documentsRepo.crossCheckRows(b.scope, aShipmentId)).toEqual([]);
      expect((await repos.documentsRepo.crossCheckRows(a.scope, aShipmentId)).length).toBeGreaterThan(0);
    },
    linkChecksToApproval: async () => {
      const [row] = await repos.documentsRepo.crossCheckRows(a.scope, aShipmentId);
      await repos.documentsRepo.linkChecksToApproval(b.scope, [row!.id], crypto.randomUUID());
      const [after] = await unwrap(db)
        .select({ approvalId: checks.approvalId })
        .from(checks)
        .where(eq(checks.id, row!.id));
      expect(after!.approvalId).toBe(row!.approvalId);
    },
    acceptDifference: async () => {
      const [row] = await repos.documentsRepo.crossCheckRows(a.scope, aShipmentId);
      expect(
        await repos.documentsRepo.acceptDifference(b.scope, {
          shipmentId: aShipmentId,
          checkIds: [row!.id],
          reason: 'x',
          userId: crypto.randomUUID(),
          now: new Date(),
        }),
      ).toEqual([]);
    },
    correctField: async () => {
      const id = await aDocument();
      await unwrap(db)
        .update(documents)
        .set({ extracted: { total: { value: 1, confidence: 0.9, source: { quote: null, page: 1 } } } })
        .where(eq(documents.id, id));
      expect(
        await repos.documentsRepo.correctField(b.scope, {
          documentId: id,
          path: 'total',
          value: 2,
          userId: crypto.randomUUID(),
          now: new Date(),
        }),
      ).toEqual({ ok: false, code: 'not_found' });
    },
    correctionRecipient: async () => {
      const id = await aDocument();
      expect(
        await repos.documentsRepo.correctionRecipient(b.scope, { documentId: id, shipmentId: aShipmentId }),
      ).toMatchObject({
        email: null,
        organizationId: null,
        messageId: null,
      });
    },
    fillShipmentRefs: async () => {
      expect(
        await repos.documentsRepo.fillShipmentRefs(b.scope, { shipmentId: aShipmentId, mblNo: 'BLEAK0001' }),
      ).toEqual([]);
      expect((await repos.shipmentsRepo.getShipment(a.scope, aShipmentId))?.mblNo).toBeNull();
    },
    applyMismatchFlag: async () => {
      expect(
        await repos.documentsRepo.applyMismatchFlag(b.scope, {
          shipmentId: aShipmentId,
          openFails: 1,
          blocking: true,
          now: new Date(),
          hadOpenFails: false,
        }),
      ).toBeNull();
      expect((await repos.shipmentsRepo.getShipment(a.scope, aShipmentId))?.statusFlag).not.toBe('blocked');
    },
    pendingMismatchApprovals: async () => {
      const [made] = await unwrap(db)
        .insert(approvals)
        .values({
          tenantId: a.id,
          crewRoleKey: 'documentation_officer',
          kind: 'resolve_mismatch',
          title: 'A mismatch',
          payload: {},
          originalPayload: {},
          shipmentId: aShipmentId,
          idempotencyKey: `iso-mismatch-${newTraceId()}`,
          traceId: newTraceId(),
        })
        .returning({ id: approvals.id });
      expect(await repos.documentsRepo.pendingMismatchApprovals(b.scope, aShipmentId)).toEqual([]);
      expect(
        (await repos.documentsRepo.pendingMismatchApprovals(a.scope, aShipmentId)).length,
      ).toBeGreaterThan(0);
      // Other cases count A's pending approvals.
      await unwrap(db).delete(approvals).where(eq(approvals.id, made!.id));
    },
    recordCheckEvent: async () => {
      // B cannot write on A's shipment timeline (composite foreign key).
      await expect(
        repos.documentsRepo.recordCheckEvent(b.scope, {
          shipmentId: aShipmentId,
          kind: 'mismatch_flagged',
          title: 'x',
          now: new Date(),
        }),
      ).rejects.toThrow();
    },
    shipmentOfCheck: async () => {
      const [row] = await repos.documentsRepo.crossCheckRows(a.scope, aShipmentId);
      expect(await repos.documentsRepo.shipmentOfCheck(b.scope, row!.id)).toBeNull();
      expect(await repos.documentsRepo.shipmentOfCheck(a.scope, row!.id)).toBe(aShipmentId);
    },
    approvalForKey: async () => {
      expect(await repos.documentsRepo.approvalForKey(b.scope, `iso-${a.id}`)).toBeNull();
      expect(await repos.documentsRepo.approvalForKey(a.scope, `iso-${a.id}`)).toBe(aApprovalId);
    },
  },
  reportsRepo: {
    saveReport: async () => {
      const id = await repos.reportsRepo.saveReport(a.scope, {
        periodKind: 'week',
        periodStart: '2031-01-06',
        periodEnd: '2031-01-12',
        metrics: { tasks: 1 },
        narrative: null,
        aiCallId: null,
      });
      expect((await repos.reportsRepo.listReports(b.scope, 'week')).map((r) => r.id)).not.toContain(id);
    },
    getReport: async () => {
      expect(
        await repos.reportsRepo.getReport(b.scope, { periodKind: 'week', periodStart: '2031-01-06' }),
      ).toBeNull();
    },
    latestReport: async () => {
      const latest = await repos.reportsRepo.latestReport(b.scope, 'week');
      expect(latest === null || latest.tenantId === b.id).toBe(true);
    },
    saveSnapshot: async () => {
      await repos.reportsRepo.saveSnapshot(a.scope, { date: '2031-02-01', metrics: { tasks: 5 } });
      expect(await repos.reportsRepo.snapshotOn(b.scope, '2031-02-01')).toBeNull();
    },
    snapshotOn: async () => {
      expect((await repos.reportsRepo.snapshotOn(a.scope, '2031-02-01'))?.metrics.tasks).toBe(5);
    },
    listReports: async () => {
      expect((await repos.reportsRepo.listReports(b.scope, 'month')).length).toBe(0);
    },
  },
  briefsRepo: {
    saveBrief: async () => {
      const day = `2030-01-${String(Math.floor(Math.random() * 28) + 1).padStart(2, '0')}`;
      const { id } = await repos.briefsRepo.saveBrief(a.scope, {
        forDate: day,
        periodStart: new Date(),
        periodEnd: new Date(),
        recipientUserId: a.owner.id,
        content: {},
        textRendered: 'A brief',
        aiCallId: null,
      });
      expect((await repos.briefsRepo.recentBriefs(b.scope)).map((x) => x.id)).not.toContain(id);
      // B cannot write a brief for A's owner (composite foreign key).
      await expect(
        repos.briefsRepo.saveBrief(b.scope, {
          forDate: day,
          periodStart: new Date(),
          periodEnd: new Date(),
          recipientUserId: a.owner.id,
          content: {},
          textRendered: 'x',
          aiCallId: null,
        }),
      ).rejects.toThrow();
    },
    latestBrief: async () => {
      expect(await repos.briefsRepo.latestBrief(b.scope, a.owner.id)).toBeNull();
    },
    claimForSending: async () => {
      const day = `2031-02-${String(Math.floor(Math.random() * 28) + 1).padStart(2, '0')}`;
      const { id } = await repos.briefsRepo.saveBrief(a.scope, {
        forDate: day,
        periodStart: new Date(),
        periodEnd: new Date(),
        recipientUserId: a.owner.id,
        content: {},
        textRendered: 'A brief',
        aiCallId: null,
      });
      expect(await repos.briefsRepo.claimForSending(b.scope, id)).toBe(false);
      expect(await repos.briefsRepo.claimForSending(a.scope, id)).toBe(true);
    },
    markBriefFailed: async () => {
      const latest = await repos.briefsRepo.latestBrief(a.scope, a.owner.id);
      if (!latest) return;
      await repos.briefsRepo.markBriefFailed(b.scope, latest.id);
      expect((await repos.briefsRepo.latestBrief(a.scope, a.owner.id))?.status).toBe(latest.status);
    },
    setConfirmation: async () => {
      const [ap] = await unwrap(db)
        .insert(approvals)
        .values({
          tenantId: a.id,
          crewRoleKey: 'pricing_officer',
          kind: 'send_email',
          title: 'A confirmation',
          status: 'rejected',
          payload: {},
          originalPayload: {},
          idempotencyKey: crypto.randomUUID(),
          traceId: 'x',
        })
        .returning({ id: approvals.id });
      // B cannot ask A's owner to confirm A's approval (composite foreign keys).
      await expect(
        repos.briefsRepo.setConfirmation(b.scope, {
          userId: a.owner.id,
          approvalId: ap!.id,
          question: 'x',
          expiresAt: new Date(Date.now() + 60_000),
        }),
      ).rejects.toThrow();
      await repos.briefsRepo.setConfirmation(a.scope, {
        userId: a.owner.id,
        approvalId: ap!.id,
        question: 'Reply YES',
        expiresAt: new Date(Date.now() + 60_000),
      });
      expect(await repos.briefsRepo.pendingConfirmation(b.scope, a.owner.id, new Date())).toBeNull();
    },
    pendingConfirmation: async () => {
      expect(await repos.briefsRepo.pendingConfirmation(b.scope, a.owner.id, new Date())).toBeNull();
    },
    clearConfirmation: async () => {
      const [ap] = await unwrap(db)
        .insert(approvals)
        .values({
          tenantId: a.id,
          crewRoleKey: 'pricing_officer',
          kind: 'send_email',
          title: 'A confirmation',
          status: 'rejected',
          payload: {},
          originalPayload: {},
          idempotencyKey: crypto.randomUUID(),
          traceId: 'x',
        })
        .returning({ id: approvals.id });
      const later = new Date(Date.now() + 60_000);
      await repos.briefsRepo.setConfirmation(a.scope, {
        userId: a.owner.id,
        approvalId: ap!.id,
        question: 'q',
        expiresAt: later,
      });
      await repos.briefsRepo.clearConfirmation(b.scope, a.owner.id);
      expect(await repos.briefsRepo.pendingConfirmation(a.scope, a.owner.id, new Date())).not.toBeNull();
    },
    briefOn: async () => {
      expect(
        await repos.briefsRepo.briefOn(b.scope, { userId: a.owner.id, forDate: '2030-01-01' }),
      ).toBeNull();
    },
    markBriefSent: async () => {
      const latest = await repos.briefsRepo.latestBrief(a.scope, a.owner.id);
      if (!latest) return;
      await repos.briefsRepo.markBriefSent(b.scope, {
        id: latest.id,
        status: 'failed',
        messageId: null,
        sentAt: new Date(),
        channel: 'x',
      });
      expect((await repos.briefsRepo.latestBrief(a.scope, a.owner.id))?.status).not.toBe('failed');
    },
    updateBriefContent: async () => {
      const latest = await repos.briefsRepo.latestBrief(a.scope, a.owner.id);
      if (!latest) return;
      await repos.briefsRepo.updateBriefContent(b.scope, latest.id, { hacked: true });
      expect((await repos.briefsRepo.latestBrief(a.scope, a.owner.id))?.content.hacked).toBeUndefined();
    },
    recentBriefs: async () => {
      expect((await repos.briefsRepo.recentBriefs(b.scope)).every((x) => x.tenantId === b.id)).toBe(true);
    },
  },
  chasesRepo: {
    stillMissing: async () => {
      const [req] = await unwrap(db)
        .insert(documentRequirements)
        .values({
          tenantId: a.id,
          shipmentId: aShipmentId,
          docType: 'certificate_of_origin',
          label: 'Certificate of origin',
          requiredForStage: 'customs',
          status: 'missing',
        })
        .returning({ id: documentRequirements.id });
      expect(await repos.chasesRepo.stillMissing(a.scope, [req!.id])).toBe(1);
      expect(await repos.chasesRepo.stillMissing(b.scope, [req!.id])).toBe(0);
    },
    chaseCandidates: async () => {
      await unwrap(db).insert(documentRequirements).values({
        tenantId: a.id,
        shipmentId: aShipmentId,
        docType: 'packing_list',
        label: 'Packing list',
        requiredForStage: 'customs',
        status: 'missing',
      });
      expect(await repos.chasesRepo.chaseCandidates(b.scope)).toEqual([]);
      expect((await repos.chasesRepo.chaseCandidates(a.scope)).map((c) => c.label)).toContain('Packing list');
    },
    chaseContact: async () => {
      expect(
        await repos.chasesRepo.chaseContact(b.scope, { organizationId: aOrgId, shipmentId: aShipmentId }),
      ).toBeNull();
    },
    chasesDraftedSince: async () => {
      expect((await repos.chasesRepo.chasesDraftedSince(b.scope, new Date(0))).size).toBe(0);
    },
    recordChaseDrafted: async () => {
      await expect(
        repos.chasesRepo.recordChaseDrafted(b.scope, {
          shipmentIds: [aShipmentId],
          approvalId: crypto.randomUUID(),
          title: 'x',
          now: new Date(),
        }),
      ).rejects.toThrow();
    },
    escalate: async () => {
      const [r] = await unwrap(db)
        .select({ id: documentRequirements.id })
        .from(documentRequirements)
        .where(eq(documentRequirements.tenantId, a.id))
        .limit(1);
      expect(await repos.chasesRepo.escalate(b.scope, [r!.id], new Date())).toEqual([]);
    },
    snooze: async () => {
      expect(
        await repos.chasesRepo.snooze(b.scope, {
          shipmentId: aShipmentId,
          until: new Date(),
          now: new Date(),
        }),
      ).toBe(0);
    },
    raiseFlag: async () => {
      expect(
        await repos.chasesRepo.raiseFlag(b.scope, {
          shipmentId: aShipmentId,
          flag: 'blocked',
          now: new Date(),
        }),
      ).toBe(false);
    },
  },
  supplierInvoicesRepo: {
    byFile: async () => {
      const { fileId } = await aInvoice();
      expect(await repos.supplierInvoicesRepo.byFile(b.scope, fileId)).toBeNull();
      expect(await repos.supplierInvoicesRepo.byFile(a.scope, fileId)).not.toBeNull();
    },
    getInvoice: async () => {
      const { id } = await aInvoice();
      expect(await repos.supplierInvoicesRepo.getInvoice(b.scope, id)).toBeNull();
      expect((await repos.supplierInvoicesRepo.getInvoice(a.scope, id))?.id).toBe(id);
    },
    findSupplier: async () => {
      const probe = { trn: null, nameNormalized: null, emailDomain: null, aiMatchedId: aOrgId };
      expect(await repos.supplierInvoicesRepo.findSupplier(b.scope, probe)).toBeNull();
      expect((await repos.supplierInvoicesRepo.findSupplier(a.scope, probe))?.id).toBe(aOrgId);
    },
    knownSuppliers: async () => {
      expect(
        (await repos.supplierInvoicesRepo.knownSuppliers(b.scope, 'almajid.example')).map((s) => s.id),
      ).not.toContain(aOrgId);
      expect(
        (await repos.supplierInvoicesRepo.knownSuppliers(a.scope, 'almajid.example')).map((s) => s.id),
      ).toContain(aOrgId);
    },
    earlierInvoices: async () => {
      const { id } = await aInvoice();
      const probe = { supplierId: aOrgId, excludeId: null, since: '2000-01-01', fileSha256: null };
      expect(await repos.supplierInvoicesRepo.earlierInvoices(b.scope, probe)).toEqual([]);
      expect((await repos.supplierInvoicesRepo.earlierInvoices(a.scope, probe)).map((i) => i.id)).toContain(
        id,
      );
    },
    expectedCost: async () => {
      expect(
        await repos.supplierInvoicesRepo.expectedCost(b.scope, aShipmentId, {
          chargeCodes: ['FREIGHT'],
          baseCurrency: 'AED',
        }),
      ).toBeNull();
    },
    billedOnShipment: async () => {
      const { id } = await repos.supplierInvoicesRepo.createFromFile(a.scope, {
        ...invoiceRecord(),
        shipmentId: aShipmentId,
        lines: [
          { description: 'Haulage', qty: 1, unitPriceMinor: 100, amountMinor: 100, vatRate: 5, vatMinor: 5 },
        ],
      });
      await repos.supplierInvoicesRepo.setStatus(a.scope, [id], 'ready_to_post', new Date());
      const probe = { shipmentId: aShipmentId, excludeId: '00000000-0000-4000-8000-000000000000' };
      expect(await repos.supplierInvoicesRepo.billedOnShipment(b.scope, probe)).toEqual([]);
      expect(
        (await repos.supplierInvoicesRepo.billedOnShipment(a.scope, probe)).map((l) => l.description),
      ).toContain('Haulage');
    },
    cachedChargeCodes: async () => {
      await repos.supplierInvoicesRepo.saveChargeCodes(a.scope, {
        organizationId: aOrgId,
        mappings: [
          {
            normalizedDescription: 'haulage a',
            chargeCode: 'TRANSPORT_LOCAL',
            vatCategory: 'standard',
            confidence: 1,
          },
        ],
      });
      expect(await repos.supplierInvoicesRepo.cachedChargeCodes(b.scope, aOrgId)).toEqual([]);
      expect((await repos.supplierInvoicesRepo.cachedChargeCodes(a.scope, aOrgId)).length).toBeGreaterThan(0);
    },
    saveChargeCodes: async () => {
      // B cannot cache mappings for A's organization (composite foreign key).
      await expect(
        repos.supplierInvoicesRepo.saveChargeCodes(b.scope, {
          organizationId: aOrgId,
          mappings: [{ normalizedDescription: 'x', chargeCode: 'X', vatCategory: 'standard', confidence: 1 }],
        }),
      ).rejects.toThrow();
    },
    createFromFile: async () => {
      await expect(
        repos.supplierInvoicesRepo.createFromFile(b.scope, { ...invoiceRecord(), fileId: aFileId }),
      ).rejects.toThrow();
    },
    saveChecks: async () => {
      const { id } = await aInvoice();
      await repos.supplierInvoicesRepo.saveChecks(b.scope, {
        invoiceId: id,
        checks: [],
        status: 'posted',
        now: new Date(),
      });
      expect((await repos.supplierInvoicesRepo.getInvoice(a.scope, id))?.status).not.toBe('posted');
    },
    checksOf: async () => {
      const { id } = await aInvoice();
      await repos.supplierInvoicesRepo.saveChecks(a.scope, {
        invoiceId: id,
        checks: [{ kind: 'invoice_trn', result: 'fail', severity: 'crit', message: 'x', details: {} }],
        status: 'flagged',
        now: new Date(),
      });
      expect(await repos.supplierInvoicesRepo.checksOf(b.scope, id)).toEqual([]);
      expect((await repos.supplierInvoicesRepo.checksOf(a.scope, id)).length).toBe(1);
    },
    readyToPost: async () => {
      const { id } = await aInvoice('ready_to_post');
      expect((await repos.supplierInvoicesRepo.readyToPost(b.scope)).map((i) => i.id)).not.toContain(id);
      expect((await repos.supplierInvoicesRepo.readyToPost(a.scope)).map((i) => i.id)).toContain(id);
    },
    setStatus: async () => {
      const { id } = await aInvoice();
      await repos.supplierInvoicesRepo.setStatus(b.scope, [id], 'posted', new Date());
      expect((await repos.supplierInvoicesRepo.getInvoice(a.scope, id))?.status).not.toBe('posted');
    },
    markPosted: async () => {
      const { id } = await aInvoice();
      await repos.supplierInvoicesRepo.markPosted(b.scope, {
        invoiceId: id,
        postingRef: 'x',
        now: new Date(),
        summary: 'x',
      });
      expect((await repos.supplierInvoicesRepo.getInvoice(a.scope, id))?.postingRef).toBeNull();
    },
    sourceOf: async () => {
      const { id } = await aInvoice();
      expect(await repos.supplierInvoicesRepo.sourceOf(b.scope, id)).toBeNull();
      expect(await repos.supplierInvoicesRepo.sourceOf(a.scope, id)).not.toBeNull();
    },
    batchPreparedOn: async () => {
      expect(await repos.supplierInvoicesRepo.batchPreparedOn(b.scope, '2026-10-27')).toBe(false);
    },
    accountMappings: async () => {
      await repos.supplierInvoicesRepo.saveAccountMapping(a.scope, {
        chargeCode: 'FREIGHT',
        accountCode: '5100',
        taxCode: null,
      });
      expect((await repos.supplierInvoicesRepo.accountMappings(b.scope)).size).toBe(0);
      expect((await repos.supplierInvoicesRepo.accountMappings(a.scope)).get('FREIGHT')?.accountCode).toBe(
        '5100',
      );
    },
    claimReadyToPost: async () => {
      const { id } = await aInvoice('ready_to_post');
      expect(
        (await repos.supplierInvoicesRepo.claimReadyToPost(b.scope, new Date())).map((r) => r.id),
      ).not.toContain(id);
      expect((await repos.supplierInvoicesRepo.getInvoice(a.scope, id))?.status).toBe('ready_to_post');
    },
    approvalEverProposed: async () => {
      expect(await repos.supplierInvoicesRepo.approvalEverProposed(b.scope, 'post_supplier_invoice:x')).toBe(
        false,
      );
    },
    supersedeFlagged: async () => {
      const { id } = await aInvoice();
      const inv = await repos.supplierInvoicesRepo.getInvoice(a.scope, id);
      await repos.supplierInvoicesRepo.saveChecks(a.scope, {
        invoiceId: id,
        checks: [],
        status: 'flagged',
        now: new Date(),
      });
      const replaced = await repos.supplierInvoicesRepo.supersedeFlagged(b.scope, {
        supplierId: inv!.supplierId ?? crypto.randomUUID(),
        invoiceNumberNormalized: inv!.invoiceNumberNormalized ?? 'x',
        keepId: crypto.randomUUID(),
        fileSha256: 'other',
        now: new Date(),
      });
      expect(replaced).toEqual([]);
      expect((await repos.supplierInvoicesRepo.getInvoice(a.scope, id))?.status).toBe('flagged');
    },
    replaceAccountMappings: async () => {
      await repos.supplierInvoicesRepo.replaceAccountMappings(b.scope, [
        { chargeCode: 'DOC', accountCode: '7777', taxCode: null },
      ]);
      expect((await repos.supplierInvoicesRepo.accountMappings(a.scope)).get('DOC')).toBeUndefined();
      expect((await repos.supplierInvoicesRepo.accountMappings(b.scope)).get('DOC')?.accountCode).toBe(
        '7777',
      );
    },
    pendingPostingApproval: async () => {
      const { id } = await aInvoice();
      expect(await repos.supplierInvoicesRepo.pendingPostingApproval(b.scope, id)).toBeNull();
    },
    detailContext: async () => {
      const { id } = await aInvoice();
      expect(await repos.supplierInvoicesRepo.detailContext(b.scope, id)).toBeNull();
      expect(await repos.supplierInvoicesRepo.detailContext(a.scope, id)).not.toBeNull();
    },
    pendingBatch: async () => {
      expect(await repos.supplierInvoicesRepo.pendingBatch(b.scope)).toBeNull();
    },
    supplierQuery: async () => {
      const { id } = await aInvoice();
      expect(await repos.supplierInvoicesRepo.supplierQuery(b.scope, id)).toBeNull();
    },
    pendingBilling: async () => {
      expect(
        await repos.supplierInvoicesRepo.pendingBilling(b.scope, {
          shipmentId: aShipmentId,
          chargeCode: 'WAITING',
        }),
      ).toBeNull();
    },
    unpostedOnCustomer: async () => {
      const { id } = await repos.supplierInvoicesRepo.createFromFile(a.scope, {
        ...invoiceRecord(),
        shipmentId: aShipmentId,
      });
      await repos.supplierInvoicesRepo.setStatus(a.scope, [id], 'ready_to_post', new Date());
      expect(await repos.supplierInvoicesRepo.unpostedOnCustomer(b.scope, aOrgId)).toEqual([]);
      expect(await repos.supplierInvoicesRepo.unpostedOnCustomer(a.scope, aOrgId)).toContain(id);
    },
    listInvoices: async () => {
      const { id } = await aInvoice();
      await repos.supplierInvoicesRepo.saveChecks(a.scope, {
        invoiceId: id,
        checks: [{ kind: 'invoice_trn', result: 'fail', severity: 'crit', message: 'x', details: {} }],
        status: 'flagged',
        now: new Date(),
      });
      const page = { filter: { issue: 'vat' as const }, page: 1, pageSize: 500 };
      for (const view of ['review', 'all'] as const) {
        expect(
          (await repos.supplierInvoicesRepo.listInvoices(b.scope, { ...page, view })).rows.map((r) => r.id),
        ).not.toContain(id);
        const rows = (await repos.supplierInvoicesRepo.listInvoices(a.scope, { ...page, view })).rows;
        expect(rows.find((r) => r.id === id)?.failed.map((f) => f.kind)).toEqual(['invoice_trn']);
      }
    },
    viewCounts: async () => {
      const { id } = await aInvoice();
      const before = await repos.supplierInvoicesRepo.viewCounts(b.scope, {});
      await repos.supplierInvoicesRepo.setStatus(a.scope, [id], 'posted', new Date());
      expect(await repos.supplierInvoicesRepo.viewCounts(b.scope, {})).toEqual(before);
      expect((await repos.supplierInvoicesRepo.viewCounts(a.scope, {})).posted).toBeGreaterThan(0);
    },
    supplierOptions: async () => {
      await aInvoice();
      expect(await repos.supplierInvoicesRepo.supplierOptions(b.scope)).not.toContainEqual(
        expect.objectContaining({ id: aOrgId }),
      );
      expect(await repos.supplierInvoicesRepo.supplierOptions(a.scope)).toContainEqual(
        expect.objectContaining({ id: aOrgId }),
      );
    },
    saveAccountMapping: async () => {
      await repos.supplierInvoicesRepo.saveAccountMapping(b.scope, {
        chargeCode: 'THC',
        accountCode: '9999',
        taxCode: null,
      });
      expect((await repos.supplierInvoicesRepo.accountMappings(a.scope)).get('THC')).toBeUndefined();
    },
  },
  inboxRepo: {
    storeInbound: async () => {
      const { connectionId } = await aInbound();
      // B cannot store a message against A's connection (composite foreign key).
      await expect(
        repos.inboxRepo.storeInbound(b.scope, {
          connectionId,
          mailboxId: null,
          channel: 'email',
          externalId: newTraceId(),
          internetMessageId: null,
          threadExternalId: null,
          fromAddress: null,
          fromName: null,
          to: [],
          cc: [],
          subject: null,
          bodyText: null,
          bodyHtmlSanitized: null,
          receivedAt: new Date(),
          headers: {},
          rawStorageKey: null,
        }),
      ).rejects.toThrow();
    },
    attachFile: async () => {
      const { messageId } = await aInbound();
      await expect(
        repos.inboxRepo.attachFile(b.scope, {
          messageId,
          storageKey: `b/${newTraceId()}`,
          filename: 'x.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 1,
          sha256: 'b'.repeat(64),
          source: 'email_attachment',
        }),
      ).rejects.toThrow();
    },
    existingMessage: async () => {
      const { messageId, connectionId } = await aInbound();
      const [m] = await unwrap(db)
        .select({ externalId: messages.externalId })
        .from(messages)
        .where(eq(messages.id, messageId));
      expect(await repos.inboxRepo.existingMessage(b.scope, connectionId, m!.externalId)).toBeNull();
      expect((await repos.inboxRepo.existingMessage(a.scope, connectionId, m!.externalId))?.id).toBe(
        messageId,
      );
    },
    getForProcessing: async () => {
      const { messageId } = await aInbound();
      expect(await repos.inboxRepo.getForProcessing(b.scope, messageId)).toBeNull();
      expect((await repos.inboxRepo.getForProcessing(a.scope, messageId))?.id).toBe(messageId);
    },
    threadShipment: async () => {
      const { internetMessageId } = await aInbound();
      const probe = {
        messageId: '00000000-0000-4000-8000-000000000000',
        threadExternalId: 'conv-a',
        replyTo: [internetMessageId],
      };
      expect(await repos.inboxRepo.threadShipment(b.scope, probe)).toBeNull();
      expect(await repos.inboxRepo.threadShipment(a.scope, probe)).toBe(aShipmentId);
    },
    shipmentsByReferences: async () => {
      const [row] = await unwrap(db)
        .select({ refs: shipments.refsNormalized })
        .from(shipments)
        .where(eq(shipments.id, aShipmentId));
      const ref = row!.refs[0]!;
      // B may hold the same ref (getShipmentByRef's case creates one): never A's shipment.
      expect((await repos.inboxRepo.shipmentsByReferences(b.scope, [ref])).get(ref)).not.toContain(
        aShipmentId,
      );
      expect((await repos.inboxRepo.shipmentsByReferences(a.scope, [ref])).get(ref)).toEqual([aShipmentId]);
    },
    linkCandidates: async () => {
      const since = new Date(Date.now() - 86_400_000);
      expect(
        (await repos.inboxRepo.linkCandidates(b.scope, { organizationId: aOrgId, since })).map(
          (c) => c.shipmentId,
        ),
      ).not.toContain(aShipmentId);
    },
    findSender: async () => {
      const [contact] = await unwrap(db)
        .select({ email: contacts.email })
        .from(contacts)
        .where(eq(contacts.organizationId, aOrgId));
      const email = contact?.email ?? null;
      expect(
        await repos.inboxRepo.findSender(b.scope, {
          email,
          domain: email?.split('@')[1] ?? null,
          domainUsable: true,
        }),
      ).toEqual({ organizationId: null, contactId: null });
    },
    bouncedOriginal: async () => {
      // B never finds A's outbound emails, by id or by address.
      expect(
        await repos.inboxRepo.bouncedOriginal(b.scope, {
          messageIds: ['<a-only@example.com>'],
          recipients: ['a-only@example.com'],
          since: new Date(0),
        }),
      ).toBeNull();
    },
    isOwnMessage: async () => {
      const [conn] = await unwrap(db)
        .insert(connections)
        .values({ tenantId: a.id, kind: 'demo_email', status: 'connected', displayName: 'A sent' })
        .returning({ id: connections.id });
      const id = `<${newTraceId()}@a.test>`;
      await unwrap(db).insert(messages).values({
        tenantId: a.id,
        connectionId: conn!.id,
        channel: 'email',
        direction: 'outbound',
        externalId: newTraceId(),
        internetMessageId: id,
      });
      expect(await repos.inboxRepo.isOwnMessage(b.scope, id)).toBe(false);
      expect(await repos.inboxRepo.isOwnMessage(a.scope, id)).toBe(true);
    },
    applyProcessing: async () => {
      const { messageId } = await aInbound();
      await repos.inboxRepo.applyProcessing(b.scope, messageId, { status: 'ignored', ignoredReason: 'x' });
      const [row] = await unwrap(db).select().from(messages).where(eq(messages.id, messageId));
      expect(row!.status).toBe('processed');
    },
    needsReview: async () => {
      const { messageId } = await aInbound('needs_review');
      expect((await repos.inboxRepo.needsReview(b.scope)).map((m) => m.id)).not.toContain(messageId);
      expect((await repos.inboxRepo.needsReview(a.scope)).map((m) => m.id)).toContain(messageId);
    },
    needsReviewCount: async () => {
      const before = await repos.inboxRepo.needsReviewCount(b.scope);
      await aInbound('needs_review');
      expect(await repos.inboxRepo.needsReviewCount(b.scope)).toBe(before);
    },
    listInbox: async () => {
      const { messageId } = await aInbound('needs_review');
      const ids = async (scope: typeof a.scope) =>
        (await repos.inboxRepo.listInbox(scope, { view: 'all', pageSize: 500 })).rows.map((m) => m.id);
      expect(await ids(b.scope)).not.toContain(messageId);
      expect(await ids(a.scope)).toContain(messageId);
    },
    inboxCounts: async () => {
      const before = await repos.inboxRepo.inboxCounts(b.scope, { since: new Date(0) });
      await aInbound('needs_review');
      expect(await repos.inboxRepo.inboxCounts(b.scope, { since: new Date(0) })).toEqual(before);
    },
    messageWork: async () => {
      const { messageId } = await aInbound();
      const item = { id: messageId, channel: 'email' as const, fromAddress: null, receivedAt: new Date() };
      expect((await repos.inboxRepo.messageWork(b.scope, [item])).get(messageId)).toEqual({
        quote: null,
        documents: [],
        invoice: null,
        repliedAt: null,
        rates: null,
      });
    },
    messageDetail: async () => {
      const { messageId } = await aInbound();
      expect(await repos.inboxRepo.messageDetail(b.scope, messageId)).toBeNull();
      expect((await repos.inboxRepo.messageDetail(a.scope, messageId))?.shipmentId).toBe(aShipmentId);
    },
    dismissReview: async () => {
      const { messageId } = await aInbound('needs_review');
      expect(await repos.inboxRepo.dismissReview(b.scope, messageId)).toBe(false);
      expect((await repos.inboxRepo.messageDetail(a.scope, messageId))?.status).toBe('needs_review');
    },
    batchOutcome: async () => {
      const { messageId } = await aInbound();
      expect(await repos.inboxRepo.batchOutcome(b.scope, [messageId])).toEqual({ linked: 0, shipments: 0 });
      expect(await repos.inboxRepo.batchOutcome(a.scope, [messageId])).toEqual({ linked: 1, shipments: 1 });
    },
    linkManually: async () => {
      const { messageId } = await aInbound('needs_review');
      expect(
        await repos.inboxRepo.linkManually(b.scope, {
          messageId,
          shipmentId: aShipmentId,
          userId: b.owner.id,
          now: new Date(),
        }),
      ).toBe(false);
      const events = await unwrap(db)
        .select()
        .from(shipmentEvents)
        .where(eq(shipmentEvents.messageId, messageId));
      expect(events).toEqual([]);
    },
  },
  forwardingRepo: {
    forwardingConfig: async () => {
      // Pure: reads one connection's config, no database.
      expect(repos.forwardingRepo.forwardingConfig({ address: 'A@X.TEST' }).address).toBe('a@x.test');
    },
    activeForwardingConnections: async () => {
      const { connectionId } = await aForwarding();
      // cross-tenant by design (one reader for every alias): every row carries its own tenant.
      const rows = await repos.forwardingRepo.activeForwardingConnections(asSystem(db));
      expect(rows.find((r) => r.connectionId === connectionId)?.tenantId).toBe(a.id);
    },
    getMailboxState: async () => {
      // Not tenant-owned: the shared mailbox's cursor.
      const account = `acct-${newTraceId()}`;
      expect(await repos.forwardingRepo.getMailboxState(asSystem(db), account)).toBeNull();
    },
    saveMailboxState: async () => {
      const account = `acct-${newTraceId()}`;
      await repos.forwardingRepo.saveMailboxState(asSystem(db), account, {
        uidValidity: '1',
        lastUid: 4,
        at: new Date(),
        error: null,
      });
      expect((await repos.forwardingRepo.getMailboxState(asSystem(db), account))?.lastUid).toBe(4);
    },
    saveMailboxError: async () => {
      const account = `acct-${newTraceId()}`;
      await repos.forwardingRepo.saveMailboxError(asSystem(db), account, 'down', new Date());
      expect((await repos.forwardingRepo.getMailboxState(asSystem(db), account))?.lastError).toBe('down');
    },
    recordRejection: async () => {
      const input = {
        account: `acct-${newTraceId()}`,
        uid: 1,
        uidValidity: '1',
        reason: 'no_alias',
        detail: null,
        fromAddress: 'x@a.test',
        subject: 'A secret',
        alias: null,
      };
      expect(await repos.forwardingRepo.recordRejection(asSystem(db), input)).toBe(true);
      expect(await repos.forwardingRepo.recordRejection(asSystem(db), input)).toBe(false);
      // Nothing of a rejected email reaches a tenant's own tables.
      const leaked = await unwrap(db)
        .select({ id: messages.id })
        .from(messages)
        .where(eq(messages.subject, 'A secret'));
      expect(leaked).toEqual([]);
    },
    noteMessageFailure: async () => {
      // Not tenant-owned: the shared mailbox's own state.
      const account = `acct-${newTraceId()}`;
      expect(await repos.forwardingRepo.noteMessageFailure(asSystem(db), account, 5, new Date())).toBe(1);
      expect(await repos.forwardingRepo.noteMessageFailure(asSystem(db), account, 5, new Date())).toBe(2);
      expect(await repos.forwardingRepo.noteMessageFailure(asSystem(db), account, 6, new Date())).toBe(1);
    },
    rejectionsSince: async () => {
      const alias = `r-${newTraceId()}@usemarsa.test`;
      expect(
        await repos.forwardingRepo.rejectionsSince(asSystem(db), {
          alias,
          reason: 'rate_limited',
          since: new Date(0),
        }),
      ).toBe(0);
    },
    // B280: not tenant-owned, keyed by the demo alias; written by the operator and the shared reader.
    demoInbox: async () => {
      expect(await repos.forwardingRepo.demoInbox(asSystem(db), `none-${newTraceId()}@x.test`)).toBeNull();
    },
    allDemoInboxes: async () => {
      expect(await repos.forwardingRepo.allDemoInboxes(asSystem(db))).toBeInstanceOf(Map);
    },
    anyDemoInboxOpen: async () => {
      expect(typeof (await repos.forwardingRepo.anyDemoInboxOpen(asSystem(db), new Date(0)))).toBe('boolean');
    },
    setDemoInboxOpen: async () => {
      const alias = `demo-${newTraceId()}@x.test`.toLowerCase();
      const operator = await createTestUser(db, null, { role: 'operator' });
      const op = asOperator(db, { userId: operator.id, role: 'operator' }, newTraceId());
      const until = new Date(Date.now() + 60_000);
      await repos.forwardingRepo.setDemoInboxOpen(op, { tenantId: a.id, alias, until, at: new Date() });
      expect((await repos.forwardingRepo.demoInbox(asSystem(db), alias))?.openUntil).toEqual(until);
      await repos.forwardingRepo.noteGuestArrival(asSystem(db), alias, new Date());
      expect((await repos.forwardingRepo.demoInbox(asSystem(db), alias))?.guestArrivals).toHaveLength(1);
      await unwrap(db).delete(demoInboxes).where(eq(demoInboxes.alias, alias));
    },
    fromSenderLastHour: async () => {
      const { connectionId } = await aForwarding();
      await unwrap(db)
        .insert(messages)
        .values({
          tenantId: a.id,
          connectionId,
          channel: 'email',
          direction: 'inbound',
          externalId: `fwd:${newTraceId()}`,
          fromAddress: 'guest@a.test',
        });
      expect(
        await repos.forwardingRepo.fromSenderLastHour(a.scope, { connectionId, address: 'GUEST@a.test' }),
      ).toBe(1);
      expect(
        await repos.forwardingRepo.fromSenderLastHour(b.scope, { connectionId, address: 'guest@a.test' }),
      ).toBe(0);
    },
    recentRejectionsFor: async () => {
      const operator = await createTestUser(db, null, { role: 'operator' });
      const op = asOperator(db, { userId: operator.id, role: 'operator' }, newTraceId());
      // Not tenant-owned: the operator's view of one alias.
      expect(await repos.forwardingRepo.recentRejectionsFor(op, `none-${newTraceId()}@x.test`)).toEqual([]);
    },
    forgetRejectionsFor: async () => {
      const alias = `gone-${newTraceId()}@x.test`.toLowerCase();
      await repos.forwardingRepo.recordRejection(asSystem(db), {
        account: 'acct',
        uid: Math.floor(Math.random() * 1e9),
        uidValidity: '1',
        reason: 'guest_limit',
        detail: null,
        fromAddress: 'guest@x.test',
        subject: 'x',
        alias,
      });
      await repos.forwardingRepo.forgetRejectionsFor(asSystem(db), alias);
      const operator = await createTestUser(db, null, { role: 'operator' });
      const op = asOperator(db, { userId: operator.id, role: 'operator' }, newTraceId());
      expect(await repos.forwardingRepo.recentRejectionsFor(op, alias)).toEqual([]);
    },
    noteGuestArrival: async () => {
      // An alias with no row: nothing to note, nothing created.
      const alias = `none-${newTraceId()}@x.test`.toLowerCase();
      await repos.forwardingRepo.noteGuestArrival(asSystem(db), alias, new Date());
      expect(await repos.forwardingRepo.demoInbox(asSystem(db), alias)).toBeNull();
    },
    setDemoExtraSenders: async () => {
      const alias = `demo-${newTraceId()}@x.test`.toLowerCase();
      const operator = await createTestUser(db, null, { role: 'operator' });
      const op = asOperator(db, { userId: operator.id, role: 'operator' }, newTraceId());
      await repos.forwardingRepo.setDemoExtraSenders(op, {
        tenantId: a.id,
        alias,
        addresses: ['x@y.test'],
        domains: ['y.test'],
        at: new Date(),
      });
      expect((await repos.forwardingRepo.demoInbox(op, alias))?.extraDomains).toEqual(['y.test']);
      await unwrap(db).delete(demoInboxes).where(eq(demoInboxes.alias, alias));
    },
    opsOverview: async () => {
      const { alias } = await aForwarding();
      const operator = await createTestUser(db, null, { role: 'operator' });
      const op = asOperator(db, { userId: operator.id, role: 'operator' }, newTraceId());
      // cross-tenant by design: the operator's console.
      const view = await repos.forwardingRepo.opsOverview(op, 'none');
      expect(view.aliases.find((x) => x.address === alias)?.tenantId).toBe(a.id);
    },
    forwardedSince: async () => {
      const { connectionId } = await aForwarding();
      await unwrap(db)
        .insert(messages)
        .values({
          tenantId: a.id,
          connectionId,
          channel: 'email',
          direction: 'inbound',
          externalId: `fwd-${newTraceId()}`,
          receivedAt: new Date(),
        });
      expect(await repos.forwardingRepo.forwardedSince(b.scope, connectionId, new Date(0))).toBe(0);
      expect(await repos.forwardingRepo.forwardedSince(a.scope, connectionId, new Date(0))).toBe(1);
    },
    markReceived: async () => {
      const { connectionId } = await aForwarding();
      await repos.forwardingRepo.markReceived(b.scope, connectionId, new Date());
      const [row] = await unwrap(db).select().from(connections).where(eq(connections.id, connectionId));
      expect(row!.lastSyncAt).toBeNull();
    },
    settingsView: async () => {
      const { alias } = await aForwarding();
      const view = await repos.forwardingRepo.settingsView(b.scope);
      expect(view?.address).not.toBe(alias);
    },
    isForwardingOnly: async () => {
      await aForwarding();
      // B has no forwarding connection of its own: A's does not make B forwarding-only.
      expect(await repos.forwardingRepo.isForwardingOnly(b.scope)).toBe(false);
    },
    saveForwarding: async () => {
      const { alias } = await aForwarding();
      const operator = await createTestUser(db, null, { role: 'operator' });
      const op = asOperator(db, { userId: operator.id, role: 'operator' }, newTraceId());
      // A's alias cannot be given to B: refused, never moved.
      expect(
        await repos.forwardingRepo.saveForwarding(op, b.id, {
          address: alias.toUpperCase(),
          allowedSenderDomains: ['b.test'],
          allowedSenderAddresses: [],
        }),
      ).toEqual({ ok: false, reason: 'address_taken' });
      const rows = await repos.forwardingRepo.activeForwardingConnections(asSystem(db));
      expect(rows.find((r) => r.address === alias)?.tenantId).toBe(a.id);
    },
    auditForwarded: async () => {
      const messageId = crypto.randomUUID();
      await repos.forwardingRepo.auditForwarded(b.scope, { messageId, forwardedBy: 'B', alias: 'b@x' });
      const rows = await unwrap(db).select().from(auditLog).where(eq(auditLog.subjectId, messageId));
      expect(rows.map((r) => r.tenantId)).toEqual([b.id]);
    },
  },
  mailSyncRepo: {
    activeMailboxes: async () => {
      const { mailboxId } = await aMailbox();
      // cross-tenant by design (the cron): every row carries its own tenant.
      const rows = await repos.mailSyncRepo.activeMailboxes(asSystem(db));
      expect(rows.find((r) => r.mailboxId === mailboxId)?.tenantId).toBe(a.id);
    },
    mailboxBySubscription: async () => {
      const { mailboxId, subscriptionId } = await aMailbox();
      expect(await repos.mailSyncRepo.mailboxBySubscription(asSystem(db), subscriptionId)).toMatchObject({
        mailboxId,
        tenantId: a.id,
      });
    },
    mailboxesToRenew: async () => {
      const { mailboxId } = await aMailbox();
      const rows = await repos.mailSyncRepo.mailboxesToRenew(asSystem(db), new Date(Date.now() + 86_400_000));
      expect(rows.find((r) => r.mailboxId === mailboxId)?.tenantId).toBe(a.id);
    },
    mailboxForSync: async () => {
      const { mailboxId } = await aMailbox();
      expect(await repos.mailSyncRepo.mailboxForSync(b.scope, mailboxId)).toBeNull();
      expect((await repos.mailSyncRepo.mailboxForSync(a.scope, mailboxId))?.mailbox.id).toBe(mailboxId);
    },
    saveSyncResult: async () => {
      const { mailboxId } = await aMailbox();
      await repos.mailSyncRepo.saveSyncResult(b.scope, mailboxId, { cursor: 'b', at: new Date() });
      expect((await repos.mailSyncRepo.mailboxForSync(a.scope, mailboxId))?.mailbox.syncCursor).toBeNull();
    },
    markSyncError: async () => {
      const { mailboxId, connectionId } = await aMailbox();
      expect(
        await repos.mailSyncRepo.markSyncError(b.scope, mailboxId, {
          message: 'x',
          connectionBroken: true,
          at: new Date(),
        }),
      ).toEqual({ newlyBroken: false, connectionName: null });
      const [conn] = await unwrap(db).select().from(connections).where(eq(connections.id, connectionId));
      expect(conn!.status).toBe('connected');
    },
    resetCursor: async () => {
      const { mailboxId } = await aMailbox();
      await repos.mailSyncRepo.saveSyncResult(a.scope, mailboxId, { cursor: 'a', at: new Date() });
      await repos.mailSyncRepo.resetCursor(b.scope, mailboxId);
      expect((await repos.mailSyncRepo.mailboxForSync(a.scope, mailboxId))?.mailbox.syncCursor).toBe('a');
    },
    saveSubscription: async () => {
      const { mailboxId, subscriptionId } = await aMailbox();
      await repos.mailSyncRepo.saveSubscription(b.scope, mailboxId, {
        subscriptionId: null,
        expiresAt: null,
      });
      expect((await repos.mailSyncRepo.mailboxForSync(a.scope, mailboxId))?.mailbox.subscriptionId).toBe(
        subscriptionId,
      );
    },
    listMailConnections: async () => {
      const { connectionId } = await aMailbox();
      expect((await repos.mailSyncRepo.listMailConnections(b.scope)).map((c) => c.id)).not.toContain(
        connectionId,
      );
    },
    connectMicrosoft: async () => {
      await repos.mailSyncRepo.connectMicrosoft(b.scope, {
        directoryId: `dir-b-${newTraceId()}`,
        displayName: 'B 365',
        verifiedDomains: ['b.test'],
        at: new Date(),
      });
      const ofA = await repos.mailSyncRepo.listMailConnections(a.scope);
      expect(ofA.every((c) => c.displayName !== 'B 365')).toBe(true);
    },
    addMailbox: async () => {
      const address = `shared-${newTraceId()}@x.test`;
      await repos.mailSyncRepo.addMailbox(b.scope, { kind: 'outlook', address, purpose: 'quotes' });
      const ofA = await repos.mailSyncRepo.listMailConnections(a.scope);
      expect(ofA.flatMap((c) => c.mailboxes).some((m) => m.address === address)).toBe(false);
    },
    CREW_OFF_NOTE: async () => expect(repos.mailSyncRepo.CREW_OFF_NOTE).toContain('switched off'),
    newMessagesToRetry: async () => {
      const { messageId } = await aInbound();
      await unwrap(db)
        .update(messages)
        .set({ status: 'new', createdAt: new Date(Date.now() - 3_600_000) })
        .where(eq(messages.id, messageId));
      // cross-tenant by design (recovery): every row carries its own tenant.
      const rows = await repos.mailSyncRepo.newMessagesToRetry(asSystem(db), new Date(), 5000);
      expect(rows.find((r) => r.id === messageId)?.tenantId).toBe(a.id);
    },
    setMailboxActive: async () => {
      const { mailboxId } = await aMailbox();
      expect(await repos.mailSyncRepo.setMailboxActive(b.scope, mailboxId, false)).toBe(false);
      expect((await repos.mailSyncRepo.mailboxForSync(a.scope, mailboxId))?.mailbox.isActive).toBe(true);
    },
  },
  messagesRepo: {
    connectionsOf: async () => {
      await unwrap(db)
        .insert(connections)
        .values({ tenantId: a.id, kind: 'demo_email', status: 'connected', displayName: 'A mail' });
      expect(await repos.messagesRepo.connectionsOf(b.scope, ['demo_email'])).toEqual([]);
      expect((await repos.messagesRepo.connectionsOf(a.scope, ['demo_email'])).length).toBeGreaterThan(0);
    },
    mailboxAddress: async () => {
      const [conn] = await unwrap(db)
        .insert(connections)
        .values({ tenantId: a.id, kind: 'demo_email', status: 'connected', displayName: 'A box' })
        .returning({ id: connections.id });
      const [box] = await unwrap(db)
        .insert(mailboxes)
        .values({ tenantId: a.id, connectionId: conn!.id, address: 'ops@a.test' })
        .returning({ id: mailboxes.id });
      expect(await repos.messagesRepo.mailboxAddress(b.scope, box!.id)).toBeNull();
      expect(await repos.messagesRepo.mailboxAddress(a.scope, box!.id)).toBe('ops@a.test');
    },
    recordOutboundMessage: async () => {
      const [conn] = await unwrap(db)
        .insert(connections)
        .values({ tenantId: a.id, kind: 'demo_email', status: 'connected', displayName: 'A out' })
        .returning({ id: connections.id });
      // The composite foreign key refuses B writing against A's connection.
      await expect(
        repos.messagesRepo.recordOutboundMessage(b.scope, {
          connectionId: conn!.id,
          channel: 'email',
          externalId: 'x',
          fromAddress: null,
          to: [],
          cc: [],
          subject: null,
          bodyText: 'x',
          sentAt: new Date(),
        }),
      ).rejects.toThrow();
    },
    outboundEmailsSince: async () => {
      // B counts its own emails only, never A's.
      const before = await repos.messagesRepo.outboundEmailsSince(b.scope, new Date(0));
      await repos.messagesRepo.outbox(a.scope, 1);
      expect(await repos.messagesRepo.outboundEmailsSince(b.scope, new Date(0))).toBe(before);
    },
    outbox: async () => {
      const ofB = await repos.messagesRepo.outbox(b.scope);
      expect(ofB.every((m) => m.subject !== 'A only outbound')).toBe(true);
    },
    externalIdOf: async () => {
      const [conn] = await unwrap(db)
        .insert(connections)
        .values({ tenantId: a.id, kind: 'demo_email', status: 'connected', displayName: 'A ext' })
        .returning({ id: connections.id });
      const [m] = await unwrap(db)
        .insert(messages)
        .values({
          tenantId: a.id,
          connectionId: conn!.id,
          channel: 'email',
          direction: 'inbound',
          externalId: 'A-ext-1',
        })
        .returning({ id: messages.id });
      expect(await repos.messagesRepo.externalIdOf(b.scope, m!.id)).toBeNull();
      expect(await repos.messagesRepo.externalIdOf(a.scope, m!.id)).toBe('A-ext-1');
    },
    whatsappConversations: async () => {
      await aWhatsApp();
      expect(await repos.messagesRepo.whatsappConversations(b.scope)).toEqual([]);
      expect((await repos.messagesRepo.whatsappConversations(a.scope)).map((c) => c.number)).toContain(
        '+971500000111',
      );
    },
    whatsappThread: async () => {
      await aWhatsApp();
      expect(await repos.messagesRepo.whatsappThread(b.scope, '+971500000111')).toEqual([]);
      expect((await repos.messagesRepo.whatsappThread(a.scope, '+971500000111')).length).toBeGreaterThan(0);
    },
    markHandled: async () => {
      const id = await aWhatsApp();
      await repos.messagesRepo.markHandled(b.scope, id, 'B was here');
      const [row] = await unwrap(db)
        .select({ summary: messages.summary })
        .from(messages)
        .where(eq(messages.id, id));
      expect(row!.summary).toBeNull();
    },
  },
  rateMemoryRepo: {
    importConnection: async () => {
      const { connectionId } = await aMemory();
      expect(await repos.rateMemoryRepo.importConnection(b.scope)).not.toBe(connectionId);
    },
    createImport: async () => {
      const bConn = await repos.rateMemoryRepo.importConnection(b.scope);
      const imp = await repos.rateMemoryRepo.createImport(b.scope, {
        source: 'upload',
        connectionId: bConn,
        days: 30,
        now: new Date(),
      });
      expect(await repos.rateMemoryRepo.getImport(a.scope, imp.id)).toBeNull();
    },
    runningImportFor: async () => {
      const mailbox = await aMailbox();
      await repos.rateMemoryRepo.createImport(a.scope, {
        source: 'outlook',
        connectionId: mailbox.connectionId,
        mailboxId: mailbox.mailboxId,
        days: 90,
        now: new Date(),
      });
      expect(await repos.rateMemoryRepo.runningImportFor(a.scope, mailbox.mailboxId)).not.toBeNull();
      expect(await repos.rateMemoryRepo.runningImportFor(b.scope, mailbox.mailboxId)).toBeNull();
      // Pilot readiness: one that has not moved for 30 minutes gave up, and no longer blocks a new import.
      const later = new Date(Date.now() + 31 * 60_000);
      expect(await repos.rateMemoryRepo.runningImportFor(a.scope, mailbox.mailboxId, later)).toBeNull();
    },
    getImport: async () => {
      const { importId } = await aMemory();
      expect(await repos.rateMemoryRepo.getImport(b.scope, importId)).toBeNull();
    },
    listImports: async () => {
      const { importId } = await aMemory();
      expect((await repos.rateMemoryRepo.listImports(b.scope, 100)).map((i) => i.id)).not.toContain(importId);
    },
    recordImportPage: async () => {
      const { importId } = await aMemory();
      await repos.rateMemoryRepo.recordImportPage(b.scope, importId, { read: 9, stored: 9, now: new Date() });
      expect((await repos.rateMemoryRepo.getImport(a.scope, importId))!.messagesRead).toBe(0);
    },
    finishImport: async () => {
      const { importId } = await aMemory();
      await repos.rateMemoryRepo.finishImport(b.scope, importId, { status: 'failed', now: new Date() });
      expect((await repos.rateMemoryRepo.getImport(a.scope, importId))!.status).toBe('running');
    },
    refreshImportRates: async () => {
      const { importId } = await aMemory();
      await repos.rateMemoryRepo.refreshImportRates(b.scope, importId);
      expect((await repos.rateMemoryRepo.getImport(a.scope, importId))!.ratesObserved).toBe(0);
    },
    historyMessageIds: async () => {
      const { messageId } = await aMemory();
      expect(await repos.rateMemoryRepo.historyMessageIds(b.scope, {})).not.toContain(messageId);
    },
    ownAddresses: async () => {
      await repos.rateMemoryRepo.setCompanyDomains(a.scope, ['tenancy-a-own.example']);
      const { addresses, domains } = await repos.rateMemoryRepo.ownAddresses(b.scope);
      expect(addresses).not.toContain(a.owner.email.toLowerCase());
      expect(domains).not.toContain('tenancy-a-own.example');
    },
    companyDomains: async () => {
      await repos.rateMemoryRepo.setCompanyDomains(a.scope, ['tenancy-a-own.example']);
      expect(await repos.rateMemoryRepo.companyDomains(b.scope)).not.toContain('tenancy-a-own.example');
    },
    setCompanyDomains: async () => {
      await repos.rateMemoryRepo.setCompanyDomains(a.scope, ['tenancy-a-own.example']);
      await repos.rateMemoryRepo.setCompanyDomains(b.scope, ['tenancy-b-own.example']);
      // B's save lands on B's own connection: A's list is unchanged.
      expect(await repos.rateMemoryRepo.companyDomains(a.scope)).toEqual(['tenancy-a-own.example']);
    },
    insertObservations: async () => {
      const { messageId } = await aMemory();
      // B cannot hang an observation on A's email: the composite foreign key refuses it.
      const text = await dbErrorText(
        repos.rateMemoryRepo.insertObservations(b.scope, [memoryObservation(messageId, `b-${newTraceId()}`)]),
      );
      expect(text).toMatch(/foreign key/);
    },
    markQuoteSent: async () => {
      const { sentId } = await aMemory();
      await repos.rateMemoryRepo.markQuoteSent(b.scope, sentId);
      const [m] = await unwrap(db)
        .select({ c: messages.classification })
        .from(messages)
        .where(eq(messages.id, sentId));
      expect(m!.c).toBeNull();
    },
    markRatesRead: async () => {
      const { messageId } = await aMemory();
      await repos.rateMemoryRepo.markRatesRead(b.scope, messageId, new Date());
      const [row] = await unwrap(db)
        .select({ ratesReadAt: messages.ratesReadAt })
        .from(messages)
        .where(eq(messages.id, messageId));
      expect(row).toEqual({ ratesReadAt: null });
    },
    clearObservedFor: async () => {
      const { messageId, observationId } = await aMemory();
      await repos.rateMemoryRepo.clearObservedFor(b.scope, messageId);
      expect(await repos.rateMemoryRepo.getObservation(a.scope, observationId, 'Asia/Dubai')).not.toBeNull();
    },
    observationsForLane: async () => {
      await aMemory();
      expect(
        await repos.rateMemoryRepo.observationsForLane(b.scope, {
          mode: 'sea_fcl',
          origins: ['CNSHA'],
          destinations: ['AEJEA'],
          since: new Date(0),
          timeZone: 'Asia/Dubai',
        }),
      ).toEqual([]);
    },
    getObservation: async () => {
      const { observationId } = await aMemory();
      expect(await repos.rateMemoryRepo.getObservation(b.scope, observationId, 'Asia/Dubai')).toBeNull();
    },
    listObservations: async () => {
      const { observationId } = await aMemory();
      const { rows } = await repos.rateMemoryRepo.listObservations(b.scope, {
        timeZone: 'Asia/Dubai',
        limit: 500,
      });
      expect(rows.map((r) => r.id)).not.toContain(observationId);
    },
    memoryStats: async () => {
      await aMemory();
      expect((await repos.rateMemoryRepo.memoryStats(b.scope)).observed).toBe(0);
    },
    confirmObservation: async () => {
      const { observationId } = await aMemory();
      expect(
        await repos.rateMemoryRepo.confirmObservation(b.scope, {
          id: observationId,
          userId: null,
          now: new Date(),
          validFrom: '2026-10-01',
          validTo: '2026-10-31',
        }),
      ).toEqual({ ok: false, reason: 'not_found' });
    },
    confirmRemembered: async () => {
      const { observationId } = await aMemory();
      expect(
        await repos.rateMemoryRepo.confirmRemembered(b.scope, observationId, {
          userId: null,
          now: new Date(),
          timeZone: 'Asia/Dubai',
          maxAgeDays: 60,
        }),
      ).toEqual({ ok: false, reason: 'not_found' });
    },
    dismissObservation: async () => {
      const { observationId } = await aMemory();
      expect(await repos.rateMemoryRepo.dismissObservation(b.scope, observationId)).toBe(false);
    },
    observedMessageIds: async () => {
      const { messageId } = await aMemory();
      expect((await repos.rateMemoryRepo.observedMessageIds(b.scope, [messageId])).size).toBe(0);
    },
    historyQuoteRequests: async () => {
      const { messageId } = await aMemory();
      expect((await repos.rateMemoryRepo.historyQuoteRequests(b.scope)).map((m) => m.id)).not.toContain(
        messageId,
      );
    },
    soldInThread: async () => {
      const { threadId } = await aMemory();
      expect(
        await repos.rateMemoryRepo.soldInThread(b.scope, {
          threadId,
          after: new Date(0),
          timeZone: 'Asia/Dubai',
        }),
      ).toEqual([]);
    },
    shadowReports: async () => {
      expect(await repos.rateMemoryRepo.shadowReports(b.scope)).toEqual([]);
    },
    shadowRunState: async () => {
      const boss = new PgBoss({
        connectionString: process.env.TEST_DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5433/marsa_test',
        supervise: false,
        schedule: false,
      });
      await boss.start();
      try {
        await boss.createQueue('shadow.run').catch(() => undefined);
        const c = await createTestTenant(db);
        await boss.send('shadow.run', { tenantId: c.id, traceId: newTraceId() });
        expect(await repos.rateMemoryRepo.shadowRunState(c.scope)).toMatchObject({ state: 'queued' });
        expect(await repos.rateMemoryRepo.shadowRunState(b.scope)).toBeNull();
      } finally {
        await boss.stop({ graceful: false, timeout: 2000 });
      }
    },
  },
  advisoriesRepo: {
    createAdvisory: async () => {
      const a1 = await repos.advisoriesRepo.createAdvisory(a.scope, {
        source: 'pasted',
        pastedText: 'A only',
        now: new Date(),
      });
      expect(await repos.advisoriesRepo.getAdvisory(b.scope, a1.id)).toBeNull();
    },
    saveReading: async () => {
      const a1 = await repos.advisoriesRepo.createAdvisory(a.scope, { source: 'pasted', now: new Date() });
      await repos.advisoriesRepo.saveReading(b.scope, a1.id, {
        status: 'read',
        title: 'B wrote',
        now: new Date(),
      });
      expect((await repos.advisoriesRepo.getAdvisory(a.scope, a1.id))?.title).toBeNull();
    },
    getAdvisory: async () => {
      const a1 = await repos.advisoriesRepo.createAdvisory(a.scope, { source: 'pasted', now: new Date() });
      expect(await repos.advisoriesRepo.getAdvisory(b.scope, a1.id)).toBeNull();
      expect((await repos.advisoriesRepo.getAdvisory(a.scope, a1.id))?.id).toBe(a1.id);
    },
    listAdvisories: async () => {
      const a1 = await repos.advisoriesRepo.createAdvisory(a.scope, { source: 'pasted', now: new Date() });
      expect((await repos.advisoriesRepo.listAdvisories(b.scope)).some((x) => x.id === a1.id)).toBe(false);
      expect((await repos.advisoriesRepo.listAdvisories(a.scope)).some((x) => x.id === a1.id)).toBe(true);
    },
    clearDrafted: async () => {
      const a1 = await repos.advisoriesRepo.createAdvisory(a.scope, { source: 'pasted', now: new Date() });
      await repos.advisoriesRepo.markDrafted(a.scope, a1.id, new Date());
      await repos.advisoriesRepo.clearDrafted(b.scope, a1.id);
      expect((await repos.advisoriesRepo.getAdvisory(a.scope, a1.id))!.draftedAt).not.toBeNull();
      await repos.advisoriesRepo.clearDrafted(a.scope, a1.id);
      expect((await repos.advisoriesRepo.getAdvisory(a.scope, a1.id))!.draftedAt).toBeNull();
    },
    markDrafted: async () => {
      const a1 = await repos.advisoriesRepo.createAdvisory(a.scope, { source: 'pasted', now: new Date() });
      expect(await repos.advisoriesRepo.markDrafted(b.scope, a1.id, new Date())).toBe(false);
      expect(await repos.advisoriesRepo.markDrafted(a.scope, a1.id, new Date())).toBe(true);
    },
    matchSubjects: async () => {
      const [q] = await unwrap(db)
        .insert(quotes)
        .values({
          tenantId: a.id,
          number: `Q-ADV-${crypto.randomUUID().slice(0, 6)}`,
          status: 'sent',
          currency: 'AED',
        })
        .returning({ id: quotes.id });
      const other = await repos.advisoriesRepo.matchSubjects(b.scope, {
        today: '2026-01-01',
        timeZone: 'Asia/Dubai',
      });
      expect(other.quotes.some((x) => x.id === q!.id)).toBe(false);
      const own = await repos.advisoriesRepo.matchSubjects(a.scope, {
        today: '2026-01-01',
        timeZone: 'Asia/Dubai',
      });
      expect(own.quotes.some((x) => x.id === q!.id)).toBe(true);
    },
    carrierCandidates: async () => {
      await unwrap(db)
        .insert(organizations)
        .values({
          tenantId: a.id,
          name: 'A Lines Advisory',
          nameNormalized: `a lines advisory ${crypto.randomUUID()}`,
          kind: 'carrier',
        });
      expect(
        (await repos.advisoriesRepo.carrierCandidates(b.scope)).some((c) => c.name === 'A Lines Advisory'),
      ).toBe(false);
      expect(
        (await repos.advisoriesRepo.carrierCandidates(a.scope)).some((c) => c.name === 'A Lines Advisory'),
      ).toBe(true);
    },
  },
  rateRequestsRepo: {
    openRequestTaken: async () => {
      // One open request per quote in A; B's own request for its own quote never collides with A's.
      const [q] = await unwrap(db)
        .insert(quotes)
        .values({ tenantId: a.id, number: `Q-RR${crypto.randomUUID().slice(0, 6)}`, sourceChannel: 'email' })
        .returning({ id: quotes.id });
      const open = { lane: {}, cargo: {}, deadlineAt: new Date(), partnerIds: [], now: new Date() };
      await repos.rateRequestsRepo.createRateRequest(a.scope, { ...open, quoteId: q!.id });
      const second = await repos.rateRequestsRepo
        .createRateRequest(a.scope, { ...open, quoteId: q!.id })
        .then(
          () => null,
          (e: unknown) => e,
        );
      expect(repos.rateRequestsRepo.openRequestTaken(second)).toBe(true);
      expect(repos.rateRequestsRepo.openRequestTaken(new Error('other'))).toBe(false);
      await unwrap(db)
        .update(rateRequests)
        .set({ status: 'closed' })
        .where(and(eq(rateRequests.tenantId, a.id), eq(rateRequests.quoteId, q!.id)));
    },
    markFlagged: async () => {
      const { r, partner } = await aRequestWithPartner('flag');
      await repos.rateRequestsRepo.markFlagged(b.scope, r.id, [partner], new Date());
      const [row] = await unwrap(db)
        .select({ flaggedAt: rateRequestRecipients.flaggedAt })
        .from(rateRequestRecipients)
        .where(eq(rateRequestRecipients.rateRequestId, r.id));
      expect(row!.flaggedAt).toBeNull();
    },
    saveComparison: async () => {
      const { r } = await aRequestWithPartner('cmp');
      await repos.rateRequestsRepo.saveComparison(b.scope, r.id, {
        recommendation: { responseId: null, reason: 'B wrote this' },
        rows: [],
      });
      const [row] = await unwrap(db).select().from(rateRequests).where(eq(rateRequests.id, r.id));
      expect(row!.recommendation).toBeNull();
    },
    chooseResponse: async () => {
      const { r } = await aRequestWithPartner('choose');
      expect(await repos.rateRequestsRepo.chooseResponse(b.scope, r.id, null, new Date())).toBe(false);
      expect(await repos.rateRequestsRepo.chooseResponse(a.scope, r.id, null, new Date())).toBe(true);
    },
    setBetterRate: async () => {
      const [q] = await unwrap(db)
        .insert(quotes)
        .values({ tenantId: a.id, number: `Q-BR-${crypto.randomUUID().slice(0, 6)}`, currency: 'AED' })
        .returning({ id: quotes.id });
      await repos.rateRequestsRepo.setBetterRate(b.scope, q!.id, crypto.randomUUID());
      const [row] = await unwrap(db).select().from(quotes).where(eq(quotes.id, q!.id));
      expect(row!.betterRateResponseId).toBeNull();
    },
    styleSampleFor: async () => {
      const [conn] = await unwrap(db)
        .insert(connections)
        .values({ tenantId: a.id, kind: 'demo_email', status: 'connected', displayName: 'A style' })
        .returning({ id: connections.id });
      await unwrap(db)
        .insert(messages)
        .values({
          tenantId: a.id,
          connectionId: conn!.id,
          channel: 'email',
          direction: 'outbound',
          externalId: `style-${crypto.randomUUID()}`,
          to: ['style@supplier-a.example'],
          bodyText: 'Dear team, A only',
        });
      expect(await repos.rateRequestsRepo.styleSampleFor(b.scope, ['style@supplier-a.example'])).toBeNull();
      expect(await repos.rateRequestsRepo.styleSampleFor(a.scope, ['style@supplier-a.example'])).toBe(
        'Dear team, A only',
      );
    },
    supplierCandidates: async () => {
      await aRequestWithPartner('cand');
      const own = await repos.rateRequestsRepo.supplierCandidates(a.scope);
      const other = await repos.rateRequestsRepo.supplierCandidates(b.scope);
      expect(own.some((c) => c.name.startsWith('A partner cand'))).toBe(true);
      expect(other.some((c) => c.name.startsWith('A partner cand'))).toBe(false);
    },
    setRecipientContact: async () => {
      const { r, partner } = await aRequestWithPartner('contact');
      const contact = await repos.supplierContactsRepo.addSupplierContact(a.scope, partner, {
        name: 'A desk',
        email: 'desk@partner-a.example',
        phone: null,
        roleTitle: null,
        notes: null,
        priority: 1,
        coverage: { modes: [], legs: [], lanes: [], cargo: [] },
      });
      if (!contact.ok) throw new Error('no contact');
      expect(
        await repos.rateRequestsRepo.setRecipientContact(b.scope, {
          approvalId: crypto.randomUUID(),
          rateRequestId: r.id,
          partnerId: partner,
          contactId: contact.id,
          routing: { kind: 'override' },
          request: { partnerOrganizationId: partner, message: {} },
          now: new Date(),
        }),
      ).toBe(false);
    },
    addToPendingBatch: async () => {
      const { r, partner } = await aRequestWithPartner('batch');
      const [ap] = await unwrap(db)
        .insert(approvals)
        .values({
          tenantId: a.id,
          crewRoleKey: 'procurement_officer',
          kind: 'send_rate_requests',
          title: 'Batch',
          status: 'pending',
          payload: { rateRequestId: r.id, requests: [] },
          originalPayload: { rateRequestId: r.id, requests: [] },
          subjectType: 'rate_request',
          subjectId: r.id,
          idempotencyKey: crypto.randomUUID(),
          traceId: newTraceId(),
        })
        .returning({ id: approvals.id });
      // A supplier not on the request yet (one already on it is picked on the quote, B271).
      void partner;
      const [added] = await unwrap(db)
        .insert(organizations)
        .values({
          tenantId: a.id,
          name: `A added ${crypto.randomUUID().slice(0, 6)}`,
          nameNormalized: `a added ${crypto.randomUUID()}`,
          kind: 'partner_agent',
          emails: ['added@partner-a.example'],
        })
        .returning({ id: organizations.id });
      const input = {
        approvalId: ap!.id,
        rateRequestId: r.id,
        partnerId: added!.id,
        reason: null,
        request: { partnerOrganizationId: added!.id, message: {} },
        now: new Date(),
      };
      expect(await repos.rateRequestsRepo.addToPendingBatch(b.scope, input)).toBe(false);
      expect(await repos.rateRequestsRepo.addToPendingBatch(a.scope, input)).toBe(true);
      // Out of the other cases' queues.
      await unwrap(db).update(approvals).set({ status: 'cancelled' }).where(eq(approvals.id, ap!.id));
    },
    requestByIdWithQuote: async () => {
      const { r } = await aRequestWithPartner('byid');
      expect(await repos.rateRequestsRepo.requestByIdWithQuote(b.scope, r.id)).toBeNull();
      expect((await repos.rateRequestsRepo.requestByIdWithQuote(a.scope, r.id))?.id).toBe(r.id);
    },
    createManualReply: async () => {
      const { r, partner } = await aRequestWithPartner('manual');
      const input = {
        rateRequestId: r.id,
        partnerId: partner,
        requestKey: crypto.randomUUID(),
        text: 'USD 1,200 per 20',
        fileId: null,
        via: 'whatsapp' as const,
        now: new Date(),
        addedBy: null,
      };
      expect(await repos.rateRequestsRepo.createManualReply(b.scope, input)).toBeNull();
      expect((await repos.rateRequestsRepo.createManualReply(a.scope, input))?.created).toBe(true);
    },
    hasLiveApproval: async () => {
      const r = await repos.rateRequestsRepo.createRateRequest(a.scope, {
        quoteId: null,
        lane: {},
        cargo: {},
        deadlineAt: new Date(),
        partnerIds: [],
        now: new Date(),
      });
      await unwrap(db).insert(approvals).values({
        tenantId: a.id,
        crewRoleKey: 'procurement_officer',
        kind: 'send_email',
        title: 'A chase',
        status: 'executed',
        payload: {},
        originalPayload: {},
        subjectType: 'rate_request',
        subjectId: r.id,
        idempotencyKey: crypto.randomUUID(),
        traceId: newTraceId(),
      });
      expect(await repos.rateRequestsRepo.hasLiveApproval(b.scope, r.id)).toBe(false);
      expect(await repos.rateRequestsRepo.hasLiveApproval(a.scope, r.id)).toBe(true);
    },
    awaitingReplies: async () => {
      const [partner] = await unwrap(db)
        .insert(organizations)
        .values({ tenantId: a.id, name: 'A partner', nameNormalized: 'a partner', kind: 'partner_agent' })
        .returning({ id: organizations.id });
      const r = await repos.rateRequestsRepo.createRateRequest(a.scope, {
        quoteId: null,
        lane: {},
        cargo: {},
        deadlineAt: new Date(Date.now() + 3_600_000),
        partnerIds: [partner!.id],
        now: new Date(),
      });
      await unwrap(db)
        .update(rateRequests)
        .set({ status: 'sent', lane: { sentAt: new Date().toISOString() } })
        .where(eq(rateRequests.id, r.id));
      expect(
        (await repos.rateRequestsRepo.awaitingReplies(b.scope, new Date())).some((x) => x.id === r.id),
      ).toBe(false);
      expect(
        (await repos.rateRequestsRepo.awaitingReplies(a.scope, new Date())).some((x) => x.id === r.id),
      ).toBe(true);
    },
    markChased: async () => {
      const [partner] = await unwrap(db)
        .insert(organizations)
        .values({ tenantId: a.id, name: 'A chased', nameNormalized: 'a chased', kind: 'partner_agent' })
        .returning({ id: organizations.id });
      const r = await repos.rateRequestsRepo.createRateRequest(a.scope, {
        quoteId: null,
        lane: {},
        cargo: {},
        deadlineAt: new Date(),
        partnerIds: [partner!.id],
        now: new Date(),
      });
      await repos.rateRequestsRepo.markChased(b.scope, r.id, [partner!.id], new Date());
      const [row] = await unwrap(db)
        .select({ chasedAt: rateRequestRecipients.chasedAt })
        .from(rateRequestRecipients)
        .where(eq(rateRequestRecipients.rateRequestId, r.id));
      expect(row!.chasedAt).toBeNull();
    },
    createRateRequest: async () => {
      const r = await repos.rateRequestsRepo.createRateRequest(b.scope, {
        quoteId: null,
        lane: {},
        cargo: {},
        deadlineAt: new Date(),
        partnerIds: [],
        now: new Date(),
      });
      expect((await repos.rateRequestsRepo.requestByRef(a.scope, r.ref))?.id).not.toBe(r.id);
      // B cannot ask A's partner (composite foreign key).
      await expect(
        repos.rateRequestsRepo.createRateRequest(b.scope, {
          quoteId: null,
          lane: {},
          cargo: {},
          deadlineAt: new Date(),
          partnerIds: [aOrgId],
          now: new Date(),
        }),
      ).rejects.toThrow();
    },
    requestForQuote: async () => {
      const [q] = await unwrap(db)
        .insert(quotes)
        .values({ tenantId: a.id, number: `Q-RR-${crypto.randomUUID().slice(0, 6)}` })
        .returning({ id: quotes.id });
      await repos.rateRequestsRepo.createRateRequest(a.scope, {
        quoteId: q!.id,
        lane: {},
        cargo: {},
        deadlineAt: new Date(),
        partnerIds: [],
        now: new Date(),
      });
      expect(await repos.rateRequestsRepo.requestForQuote(b.scope, q!.id)).toBeNull();
      expect(await repos.rateRequestsRepo.requestForQuote(a.scope, q!.id)).not.toBeNull();
    },
    requestByRef: async () => {
      const r = await repos.rateRequestsRepo.createRateRequest(a.scope, {
        quoteId: null,
        lane: {},
        cargo: {},
        deadlineAt: new Date(),
        partnerIds: [],
        now: new Date(),
      });
      // References are per company: B may have its own RR with the same number, never A's.
      expect((await repos.rateRequestsRepo.requestByRef(b.scope, r.ref))?.id).not.toBe(r.id);
      expect((await repos.rateRequestsRepo.requestByRef(a.scope, r.ref))?.id).toBe(r.id);
    },
    recordResponse: async () => {
      const r = await repos.rateRequestsRepo.createRateRequest(a.scope, {
        quoteId: null,
        lane: {},
        cargo: {},
        deadlineAt: new Date(),
        partnerIds: [aOrgId],
        now: new Date(),
      });
      await expect(
        repos.rateRequestsRepo.recordResponse(b.scope, {
          rateRequestId: r.id,
          partnerId: aOrgId,
          messageId: null,
          declined: false,
          priceLines: [],
          totalMinor: 1,
          currency: 'USD',
          validUntil: null,
          transitDays: null,
          conditions: null,
          confidence: null,
          now: new Date(),
        }),
      ).rejects.toThrow();
      expect(await repos.rateRequestsRepo.responsesOf(a.scope, r.id)).toEqual([]);
    },
    responsesOf: async () => {
      const r = await repos.rateRequestsRepo.createRateRequest(a.scope, {
        quoteId: null,
        lane: {},
        cargo: {},
        deadlineAt: new Date(),
        partnerIds: [aOrgId],
        now: new Date(),
      });
      await repos.rateRequestsRepo.recordResponse(a.scope, {
        rateRequestId: r.id,
        partnerId: aOrgId,
        messageId: null,
        declined: false,
        priceLines: [],
        totalMinor: 100,
        currency: 'USD',
        validUntil: null,
        transitDays: null,
        conditions: null,
        confidence: null,
        now: new Date(),
      });
      expect(await repos.rateRequestsRepo.responsesOf(b.scope, r.id)).toEqual([]);
      expect(await repos.rateRequestsRepo.responsesOf(a.scope, r.id)).toHaveLength(1);
    },
    markBest: async () => {
      const r = await repos.rateRequestsRepo.createRateRequest(a.scope, {
        quoteId: null,
        lane: {},
        cargo: {},
        deadlineAt: new Date(),
        partnerIds: [aOrgId],
        now: new Date(),
      });
      const rec = await repos.rateRequestsRepo.recordResponse(a.scope, {
        rateRequestId: r.id,
        partnerId: aOrgId,
        messageId: null,
        declined: false,
        priceLines: [],
        totalMinor: 100,
        currency: 'USD',
        validUntil: null,
        transitDays: null,
        conditions: null,
        confidence: null,
        now: new Date(),
      });
      await repos.rateRequestsRepo.markBest(b.scope, r.id, rec.responseId);
      expect((await repos.rateRequestsRepo.responsesOf(a.scope, r.id))[0]!.isBest).toBe(false);
    },
    partnerCandidates: async () => {
      expect((await repos.rateRequestsRepo.partnerCandidates(b.scope)).map((p) => p.id)).not.toContain(
        aOrgId,
      );
    },
    pastDeadline: async () => {
      const r = await repos.rateRequestsRepo.createRateRequest(a.scope, {
        quoteId: null,
        lane: {},
        cargo: {},
        deadlineAt: new Date(Date.now() - 60_000),
        partnerIds: [],
        now: new Date(),
      });
      await unwrap(db).update(rateRequests).set({ status: 'sent' }).where(eq(rateRequests.id, r.id));
      expect((await repos.rateRequestsRepo.pastDeadline(b.scope, new Date())).map((x) => x.id)).not.toContain(
        r.id,
      );
      expect((await repos.rateRequestsRepo.pastDeadline(a.scope, new Date())).map((x) => x.id)).toContain(
        r.id,
      );
    },
    updateRequest: async () => {
      const r = await repos.rateRequestsRepo.createRateRequest(a.scope, {
        quoteId: null,
        lane: {},
        cargo: {},
        deadlineAt: new Date(),
        partnerIds: [],
        now: new Date(),
      });
      await repos.rateRequestsRepo.updateRequest(b.scope, r.id, { status: 'closed', now: new Date() });
      expect((await repos.rateRequestsRepo.requestByRef(a.scope, r.ref))?.status).toBe('drafted');
    },
  },
  pipelineRepo: {
    periodFigures: async () => {
      await unwrap(db)
        .insert(quotes)
        .values({
          tenantId: a.id,
          number: `QF-${crypto.randomUUID().slice(0, 6)}`,
          status: 'lost',
          outcomeReason: 'a-only-reason',
          outcomeAt: new Date(),
        });
      const period = { start: new Date(Date.now() - 86_400_000), end: new Date(Date.now() + 60_000) };
      expect((await repos.pipelineRepo.periodFigures(b.scope, period)).lostReasons).not.toContain(
        'a-only-reason',
      );
      expect((await repos.pipelineRepo.periodFigures(a.scope, period)).lostReasons).toContain(
        'a-only-reason',
      );
    },
    openCards: async () => {
      const number = `QO-${crypto.randomUUID().slice(0, 6)}`;
      await unwrap(db).insert(quotes).values({ tenantId: a.id, number, status: 'draft' });
      expect(await repos.pipelineRepo.openCards(b.scope, { search: number })).toEqual([]);
      expect((await repos.pipelineRepo.openCards(a.scope, { search: number })).map((c) => c.number)).toEqual([
        number,
      ]);
    },
    listQuotes: async () => {
      const number = `QL-${crypto.randomUUID().slice(0, 6)}`;
      await unwrap(db).insert(quotes).values({ tenantId: a.id, number, status: 'draft' });
      const period = { start: new Date(Date.now() - 86_400_000), end: new Date(Date.now() + 60_000) };
      for (const view of ['all', 'waiting'] as const) {
        const input = { view, period, filter: { search: number }, page: 1, pageSize: 10 };
        expect((await repos.pipelineRepo.listQuotes(b.scope, input)).total).toBe(0);
        expect((await repos.pipelineRepo.listQuotes(a.scope, input)).total).toBe(1);
      }
    },
    viewCounts: async () => {
      const number = `QV-${crypto.randomUUID().slice(0, 6)}`;
      await unwrap(db).insert(quotes).values({ tenantId: a.id, number, status: 'sent', sentAt: new Date() });
      const input = {
        period: { start: new Date(Date.now() - 86_400_000), end: new Date(Date.now() + 60_000) },
        filter: { search: number },
      };
      expect(await repos.pipelineRepo.viewCounts(b.scope, input)).toMatchObject({ all: 0, sent: 0 });
      expect(await repos.pipelineRepo.viewCounts(a.scope, input)).toMatchObject({ all: 1, sent: 1 });
    },
    customerOptions: async () => {
      const [org] = await unwrap(db)
        .insert(organizations)
        .values({
          tenantId: a.id,
          name: 'A quote customer',
          nameNormalized: 'a quote customer',
          kind: 'customer',
        })
        .returning({ id: organizations.id });
      await unwrap(db)
        .insert(quotes)
        .values({ tenantId: a.id, number: `QC-${crypto.randomUUID().slice(0, 6)}`, customerId: org!.id });
      expect((await repos.pipelineRepo.customerOptions(b.scope)).map((o) => o.id)).not.toContain(org!.id);
      expect((await repos.pipelineRepo.customerOptions(a.scope)).map((o) => o.id)).toContain(org!.id);
    },
  },
  addinRepo: {
    messageByInternetId: async () => {
      const [conn] = await unwrap(db)
        .insert(connections)
        .values({ tenantId: a.id, kind: 'demo_email', status: 'connected', displayName: 'A' })
        .returning({ id: connections.id });
      const mid = `<addin-${crypto.randomUUID()}@a.test>`;
      await unwrap(db)
        .insert(messages)
        .values({
          tenantId: a.id,
          connectionId: conn!.id,
          channel: 'email',
          direction: 'inbound',
          externalId: `addin-${crypto.randomUUID()}`,
          internetMessageId: mid,
        });
      expect(await repos.addinRepo.messageByInternetId(b.scope, mid)).toBeNull();
      // Office.js may give it without the angle brackets.
      expect(await repos.addinRepo.messageByInternetId(a.scope, mid.slice(1, -1))).not.toBeNull();
    },
    quoteForMessage: async () => {
      const [q] = await unwrap(db)
        .select({ requestMessageId: quotes.requestMessageId })
        .from(quotes)
        .where(and(eq(quotes.tenantId, a.id), sql`${quotes.requestMessageId} is not null`))
        .limit(1);
      const messageId = q?.requestMessageId ?? crypto.randomUUID();
      expect(await repos.addinRepo.quoteForMessage(b.scope, messageId)).toBeNull();
    },
  },
  searchRepo: {
    search: async () => {
      // A's shipment is found by its reference in A only.
      const ofA = await repos.searchRepo.search(a.scope, aShipmentRef, { limit: 20 });
      expect(ofA.shipments.some((s) => s.id === aShipmentId)).toBe(true);
      const ofB = await repos.searchRepo.search(b.scope, aShipmentRef, { limit: 20 });
      expect(ofB.shipments.some((s) => s.id === aShipmentId)).toBe(false);
    },
  },
  exportsRepo: {
    tenantExport: async () => {
      const ofB = await repos.exportsRepo.tenantExport(b.scope);
      for (const rows of Object.values(ofB)) expect(rows.every((r) => r.tenantId === b.id)).toBe(true);
      expect(ofB.approvals!.some((r) => r.id === aApprovalId)).toBe(false);
      // No secrets in an export.
      expect(ofB.users!.some((u) => 'passwordHash' in u)).toBe(false);
      expect(ofB.connections!.every((c) => !('credentialsEncrypted' in c))).toBe(true);
    },
  },
  crewStatsRepo: {
    pricingMonth: async () => {
      await unwrap(db)
        .insert(quotes)
        .values({
          tenantId: a.id,
          number: `Q-A-${Math.floor(Math.random() * 1e6)}`,
          handedToPersonReason: 'Hazardous cargo',
          requestReceivedAt: new Date(),
        });
      const period = { start: new Date(Date.now() - 86_400_000), end: new Date(Date.now() + 60_000) };
      expect((await repos.crewStatsRepo.pricingMonth(b.scope, period)).handovers).toEqual([]);
      expect((await repos.crewStatsRepo.pricingMonth(a.scope, period)).handovers.length).toBeGreaterThan(0);
    },
    roleActions: async () => {
      await unwrap(db).insert(auditLog).values({
        tenantId: a.id,
        actorType: 'crew',
        actorRoleKey: 'pricing_officer',
        action: 'tenancy.role_action',
        summary: 'A only',
        traceId: newTraceId(),
      });
      const seen = async (scope: typeof a.scope) =>
        (await repos.crewStatsRepo.roleActions(scope, 'pricing_officer')).some(
          (r) => r.action === 'tenancy.role_action',
        );
      expect(await seen(b.scope)).toBe(false);
      expect(await seen(a.scope)).toBe(true);
    },
    actionCount: async () => {
      await unwrap(db).insert(auditLog).values({
        tenantId: a.id,
        actorType: 'crew',
        action: 'tenancy.crew_stat',
        summary: 'A only',
        traceId: newTraceId(),
      });
      expect(await repos.crewStatsRepo.actionCount(b.scope, 'tenancy.crew_stat', new Date(0))).toBe(0);
      expect(
        await repos.crewStatsRepo.actionCount(a.scope, 'tenancy.crew_stat', new Date(0)),
      ).toBeGreaterThan(0);
    },
    linking: async () => {
      const window = { today: new Date(0), weekAgo: new Date(0) };
      const before = await repos.crewStatsRepo.linking(b.scope, window);
      const [conn] = await unwrap(db)
        .insert(connections)
        .values({ tenantId: a.id, kind: 'demo_email', status: 'connected', displayName: 'A links' })
        .returning({ id: connections.id });
      await unwrap(db).insert(messages).values({
        tenantId: a.id,
        connectionId: conn!.id,
        channel: 'email',
        direction: 'inbound',
        externalId: newTraceId(),
        shipmentId: aShipmentId,
        linkMethod: 'manual',
        receivedAt: new Date(),
      });
      expect(await repos.crewStatsRepo.linking(b.scope, window)).toEqual(before);
    },
    documentsRecovered: async () => {
      const before = await repos.crewStatsRepo.documentsRecovered(b.scope, new Date(0));
      const [document] = await unwrap(db)
        .insert(documents)
        .values({ tenantId: a.id, fileId: aFileId, shipmentId: aShipmentId, docType: 'packing_list' })
        .returning({ id: documents.id });
      await unwrap(db).insert(documentRequirements).values({
        tenantId: a.id,
        shipmentId: aShipmentId,
        docType: 'packing_list',
        label: 'Packing list',
        requiredForStage: 'customs',
        status: 'received',
        documentId: document!.id,
        chaseCount: 1,
      });
      expect(await repos.crewStatsRepo.documentsRecovered(b.scope, new Date(0))).toBe(before);
    },
    partnerRequests: async () => {
      const before = await repos.crewStatsRepo.partnerRequests(b.scope, new Date(0));
      const [request] = await unwrap(db)
        .insert(rateRequests)
        .values({ tenantId: a.id, ref: `RR-T${crypto.randomUUID().slice(0, 6)}`, lane: {}, status: 'sent' })
        .returning({ id: rateRequests.id });
      await unwrap(db)
        .insert(rateRequestRecipients)
        .values({ tenantId: a.id, rateRequestId: request!.id, partnerId: aOrgId });
      expect(await repos.crewStatsRepo.partnerRequests(b.scope, new Date(0))).toEqual(before);
    },
    wonAfterFollowup: async () => {
      const before = await repos.crewStatsRepo.wonAfterFollowup(b.scope, new Date(0));
      await unwrap(db)
        .insert(quotes)
        .values({
          tenantId: a.id,
          number: `QW-${crypto.randomUUID().slice(0, 6)}`,
          status: 'won',
          followupCount: 1,
          outcomeAt: new Date(),
        });
      expect(await repos.crewStatsRepo.wonAfterFollowup(b.scope, new Date(0))).toBe(before);
    },
    moneyFound: async () => {
      const before = await repos.crewStatsRepo.moneyFound(b.scope, new Date(0));
      await unwrap(db)
        .insert(checks)
        .values({
          tenantId: a.id,
          kind: 'unbilled_cost',
          subjectType: 'shipment',
          subjectId: aShipmentId,
          result: 'warn',
          severity: 'warn',
          message: 'A only',
          details: { amountMinor: 100 },
        });
      expect(await repos.crewStatsRepo.moneyFound(b.scope, new Date(0))).toEqual(before);
    },
    unbilledHints: async () => {
      const before = await repos.crewStatsRepo.unbilledHints(b.scope, new Date(0));
      await unwrap(db)
        .insert(checks)
        .values({
          tenantId: a.id,
          kind: 'invoice_vs_expected_cost',
          subjectType: 'supplier_invoice',
          subjectId: aShipmentId,
          result: 'warn',
          severity: 'info',
          message: 'A only',
          details: { unbilled: [{ index: 0, amountMinor: 100 }] },
        });
      expect(await repos.crewStatsRepo.unbilledHints(b.scope, new Date(0))).toBe(before);
    },
    collections: async () => {
      const before = await repos.crewStatsRepo.collections(b.scope, new Date(0));
      const { invoiceId } = await anOverdueInvoice();
      await unwrap(db)
        .update(customerInvoices)
        .set({ reminderCount: 1 })
        .where(eq(customerInvoices.id, invoiceId));
      expect(await repos.crewStatsRepo.collections(b.scope, new Date(0))).toEqual(before);
    },
    tenderWork: async () => {
      const before = await repos.crewStatsRepo.tenderWork(b.scope, new Date(0));
      await aTender();
      expect(await repos.crewStatsRepo.tenderWork(b.scope, new Date(0))).toEqual(before);
    },
    knowledgeWork: async () => {
      const before = await repos.crewStatsRepo.knowledgeWork(b.scope, new Date(0));
      await aQuestion();
      expect(await repos.crewStatsRepo.knowledgeWork(b.scope, new Date(0))).toEqual(before);
    },
    roleActivity: async () => {
      const [row] = await unwrap(db)
        .insert(auditLog)
        .values({
          tenantId: a.id,
          actorType: 'crew',
          actorRoleKey: 'tender_analyst',
          // Not a task action: other cases count A's tasks exactly.
          action: 'tender.mapped',
          summary: 'A only',
          traceId: newTraceId(),
        })
        .returning({ id: auditLog.id });
      const list = await repos.crewStatsRepo.roleActivity(b.scope, { roleKey: 'tender_analyst', limit: 200 });
      expect(list.some((r) => r.id === row!.id)).toBe(false);
    },
    pendingByRole: async () => {
      const before = await repos.crewStatsRepo.pendingByRole(b.scope);
      expect(before.get('pricing_officer') ?? 0).toBe(
        (await repos.crewStatsRepo.pendingByRole(b.scope)).get('pricing_officer') ?? 0,
      );
      expect((await repos.crewStatsRepo.pendingByRole(a.scope)).get('pricing_officer')).toBeGreaterThan(0);
    },
  },
  knowledgeRepo: {
    createSource: async () => {
      const id = await repos.knowledgeRepo.createSource(b.scope, {
        title: 'B SOP',
        kind: 'sop',
        fileId: null,
        textContent: 'b',
        organizationId: null,
      });
      expect(await repos.knowledgeRepo.getSource(a.scope, id)).toBeNull();
    },
    listSources: async () => {
      const { sourceId } = await aSource();
      expect((await repos.knowledgeRepo.listSources(b.scope)).some((r) => r.source.id === sourceId)).toBe(
        false,
      );
    },
    getSource: async () => {
      const { sourceId } = await aSource();
      expect(await repos.knowledgeRepo.getSource(b.scope, sourceId)).toBeNull();
      expect((await repos.knowledgeRepo.getSource(a.scope, sourceId))?.id).toBe(sourceId);
    },
    sourceDetail: async () => {
      const { sourceId } = await aSource();
      expect(await repos.knowledgeRepo.sourceDetail(b.scope, sourceId)).toBeNull();
      expect((await repos.knowledgeRepo.sourceDetail(a.scope, sourceId))?.source.id).toBe(sourceId);
    },
    sourceChunks: async () => {
      const { sourceId, chunkId } = await aSource();
      expect(await repos.knowledgeRepo.sourceChunks(b.scope, sourceId)).toEqual([]);
      expect((await repos.knowledgeRepo.sourceChunks(a.scope, sourceId)).map((c) => c.id)).toEqual([chunkId]);
    },
    setSourceStatus: async () => {
      const { sourceId } = await aSource();
      await repos.knowledgeRepo.setSourceStatus(b.scope, sourceId, { status: 'failed', now: new Date() });
      expect((await repos.knowledgeRepo.getSource(a.scope, sourceId))?.status).toBe('ready');
    },
    replaceChunks: async () => {
      const { sourceId, chunkId } = await aSource();
      await expect(
        repos.knowledgeRepo.replaceChunks(b.scope, sourceId, [
          { ordinal: 0, content: 'b', embedding: unitVector(1), metadata: {} },
        ]),
      ).rejects.toThrow();
      expect((await repos.knowledgeRepo.chunksByIds(a.scope, [chunkId])).length).toBe(1);
    },
    deleteSource: async () => {
      const { sourceId } = await aSource();
      expect(await repos.knowledgeRepo.deleteSource(b.scope, sourceId)).toBe(false);
      expect(await repos.knowledgeRepo.getSource(a.scope, sourceId)).not.toBeNull();
    },
    searchChunks: async () => {
      const { chunkId } = await aSource();
      const hits = await repos.knowledgeRepo.searchChunks(b.scope, { embedding: unitVector(0), limit: 50 });
      expect(hits.some((h) => h.id === chunkId)).toBe(false);
      const own = await repos.knowledgeRepo.searchChunks(a.scope, { embedding: unitVector(0), limit: 50 });
      expect(own.some((h) => h.id === chunkId)).toBe(true);
    },
    chunksByIds: async () => {
      const { chunkId } = await aSource();
      expect(await repos.knowledgeRepo.chunksByIds(b.scope, [chunkId])).toEqual([]);
    },
    knownCustomers: async () => {
      expect(
        (await repos.knowledgeRepo.knownCustomers(b.scope, 'anything')).some((c) => c.id === aOrgId),
      ).toBe(false);
    },
    customerFacts: async () => {
      expect(await repos.knowledgeRepo.customerFacts(b.scope, [aOrgId])).toEqual([]);
      expect(await repos.knowledgeRepo.customerFacts(a.scope, [aOrgId])).toHaveLength(1);
    },
    recordQuestion: async () => {
      const id = await repos.knowledgeRepo.recordQuestion(b.scope, {
        userId: b.owner.id,
        question: 'B question',
        answer: 'B answer',
        grounded: false,
        citedChunkIds: [],
        aiCallId: null,
        now: new Date(),
      });
      expect((await repos.knowledgeRepo.unansweredQuestions(a.scope, 200)).some((q) => q.id === id)).toBe(
        false,
      );
    },
    setHelpful: async () => {
      const { questionId } = await aQuestion();
      expect(
        await repos.knowledgeRepo.setHelpful(b.scope, { id: questionId, userId: a.owner.id, helpful: true }),
      ).toBe(false);
    },
    recentQuestions: async () => {
      await aQuestion();
      expect(await repos.knowledgeRepo.recentQuestions(b.scope, a.owner.id)).toEqual([]);
    },
    unembeddedChunks: async () => {
      await unwrap(db)
        .insert(knowledgeChunks)
        .values({
          tenantId: a.id,
          sourceId: (await aSource()).sourceId,
          ordinal: 1,
          content: 'A, not embedded',
        });
      expect(await repos.knowledgeRepo.unembeddedChunks(b.scope)).toBe(0);
      expect(await repos.knowledgeRepo.unembeddedChunks(a.scope)).toBeGreaterThan(0);
    },
    unansweredQuestions: async () => {
      const { questionId } = await aQuestion();
      expect(
        (await repos.knowledgeRepo.unansweredQuestions(b.scope, 200)).some((q) => q.id === questionId),
      ).toBe(false);
      expect(
        (await repos.knowledgeRepo.unansweredQuestions(a.scope, 200)).some((q) => q.id === questionId),
      ).toBe(true);
    },
  },
  tendersRepo: {
    createTender: async () => {
      const id = await repos.tendersRepo.createTender(b.scope, {
        name: 'B tender',
        customerId: null,
        fileId: await bFile(),
        deadlineAt: null,
      });
      expect(await repos.tendersRepo.getTender(a.scope, id)).toBeNull();
    },
    listTenders: async () => {
      const { tenderId } = await aTender();
      expect((await repos.tendersRepo.listTenders(b.scope)).some((r) => r.tender.id === tenderId)).toBe(
        false,
      );
      expect((await repos.tendersRepo.listTenders(a.scope)).some((r) => r.tender.id === tenderId)).toBe(true);
    },
    getTender: async () => {
      const { tenderId } = await aTender();
      expect(await repos.tendersRepo.getTender(b.scope, tenderId)).toBeNull();
      expect((await repos.tendersRepo.getTender(a.scope, tenderId))?.tender.id).toBe(tenderId);
    },
    moveTender: async () => {
      const { tenderId } = await aTender();
      expect(
        await repos.tendersRepo.moveTender(b.scope, tenderId, {
          from: ['uploaded'],
          to: 'failed',
          now: new Date(),
        }),
      ).toBe(false);
      expect((await repos.tendersRepo.getTender(a.scope, tenderId))?.tender.status).toBe('uploaded');
    },
    saveMapping: async () => {
      const { tenderId } = await aTender();
      await repos.tendersRepo.saveMapping(b.scope, tenderId, {
        state: { sheets: [], suggestions: [], mappings: [], confirmed: false },
        currency: 'USD',
        laneCount: 9,
        now: new Date(),
      });
      expect((await repos.tendersRepo.getTender(a.scope, tenderId))?.tender.laneCount).toBe(0);
    },
    confirmMapping: async () => {
      const { tenderId } = await aTender('mapping_review');
      expect(
        await repos.tendersRepo.confirmMapping(b.scope, tenderId, {
          state: { sheets: [], suggestions: [], mappings: [], confirmed: false },
          strategy: { markupPercent: null, volumeDiscount: null },
          currency: 'USD',
          deadlineAt: null,
          now: new Date(),
        }),
      ).toBe(false);
    },
    saveLanes: async () => {
      const { tenderId } = await aTender();
      await expect(repos.tendersRepo.saveLanes(b.scope, tenderId, [tenderLane()])).rejects.toThrow();
      expect(await repos.tendersRepo.allLanes(a.scope, tenderId)).toEqual([]);
    },
    refreshCounts: async () => {
      const { tenderId } = await aTender(undefined, true);
      expect(await repos.tendersRepo.refreshCounts(b.scope, tenderId, new Date())).toEqual({
        lanes: 0,
        priced: 0,
        gaps: 0,
      });
    },
    setProgress: async () => {
      const { tenderId } = await aTender();
      await repos.tendersRepo.setProgress(b.scope, tenderId, {
        lanes: 9,
        priced: 9,
        gaps: 0,
        now: new Date(),
      });
      expect((await repos.tendersRepo.getTender(a.scope, tenderId))?.tender.laneCount).toBe(0);
    },
    laneOutlines: async () => {
      const { tenderId } = await aTender(undefined, true);
      expect(await repos.tendersRepo.laneOutlines(b.scope, [tenderId])).toEqual([]);
      expect(await repos.tendersRepo.laneOutlines(a.scope, [tenderId])).toHaveLength(1);
    },
    allLanes: async () => {
      const { tenderId } = await aTender(undefined, true);
      expect(await repos.tendersRepo.allLanes(b.scope, tenderId)).toEqual([]);
    },
    editLanePrice: async () => {
      const { tenderId } = await aTender(undefined, true);
      const [lane] = await repos.tendersRepo.allLanes(a.scope, tenderId);
      expect(
        await repos.tendersRepo.editLanePrice(b.scope, {
          tenderId,
          currency: 'USD',
          laneId: lane!.id,
          band: 0,
          sellMinor: 1,
          userName: 'B',
          now: new Date(),
        }),
      ).toBeNull();
    },
    fillFromPartner: async () => {
      const { tenderId } = await aTender(undefined, true);
      const [lane] = await repos.tendersRepo.allLanes(a.scope, tenderId);
      expect(
        await repos.tendersRepo.fillFromPartner(b.scope, {
          laneIds: [lane!.id],
          costMinor: 1,
          sellMinor: 2,
          currency: 'USD',
          note: 'x',
          transitDays: null,
          validTo: null,
          now: new Date(),
        }),
      ).toBe(0);
    },
    markAsked: async () => {
      const { tenderId } = await aTender(undefined, true);
      const [lane] = await repos.tendersRepo.allLanes(a.scope, tenderId);
      await repos.tendersRepo.markAsked(b.scope, [lane!.id], 'B asked');
      expect((await repos.tendersRepo.allLanes(a.scope, tenderId))[0]?.notes).toBeNull();
    },
    pendingSubmission: async () => {
      const { tenderId } = await aTender();
      await unwrap(db)
        .insert(approvals)
        .values({
          tenantId: a.id,
          crewRoleKey: 'tender_analyst',
          kind: 'submit_tender',
          title: 'A submission',
          payload: { tenderId, fileId: aFileId },
          originalPayload: {},
          requiredRole: 'manager',
          idempotencyKey: `submit_tender:${tenderId}`,
          traceId: newTraceId(),
        });
      expect(await repos.tendersRepo.pendingSubmission(b.scope, tenderId)).toBeNull();
      expect((await repos.tendersRepo.pendingSubmission(a.scope, tenderId))?.fileId).toBe(aFileId);
      await unwrap(db)
        .update(approvals)
        .set({ status: 'cancelled' })
        .where(eq(approvals.idempotencyKey, `submit_tender:${tenderId}`));
    },
    claimForAsking: async () => {
      const { tenderId } = await aTender(undefined, true);
      const [lane] = await repos.tendersRepo.allLanes(a.scope, tenderId);
      expect(await repos.tendersRepo.claimForAsking(b.scope, [lane!.id])).toEqual([]);
      expect(await repos.tendersRepo.claimForAsking(a.scope, [lane!.id])).toEqual([lane!.id]);
    },
    setOutput: async () => {
      const { tenderId } = await aTender();
      await repos.tendersRepo.setOutput(b.scope, tenderId, { fileId: aFileId, now: new Date() });
      expect((await repos.tendersRepo.getTender(a.scope, tenderId))?.tender.outputFileId).toBeNull();
    },
  },
  creditRepo: {
    customersOwing: async () => {
      const { customerId } = await anOverdueInvoice();
      expect((await repos.creditRepo.customersOwing(b.scope)).some((c) => c.id === customerId)).toBe(false);
      expect((await repos.creditRepo.customersOwing(a.scope)).some((c) => c.id === customerId)).toBe(true);
    },
    openInvoicesOf: async () => {
      const { customerId } = await anOverdueInvoice();
      expect(await repos.creditRepo.openInvoicesOf(b.scope, customerId)).toEqual([]);
      expect(await repos.creditRepo.openInvoicesOf(a.scope, customerId)).toHaveLength(1);
    },
    invoicesByIds: async () => {
      const { invoiceId } = await anOverdueInvoice();
      expect(await repos.creditRepo.invoicesByIds(b.scope, [invoiceId])).toEqual([]);
      expect(await repos.creditRepo.invoicesByIds(a.scope, [invoiceId])).toHaveLength(1);
    },
    lastReminder: async () => {
      const { customerId, invoiceId } = await anOverdueInvoice('executed');
      expect(await repos.creditRepo.lastReminder(b.scope, customerId, [invoiceId])).toBeNull();
      expect((await repos.creditRepo.lastReminder(a.scope, customerId, [invoiceId]))?.step).toBe('friendly');
    },
    pendingReminders: async () => {
      const { customerId } = await anOverdueInvoice('pending');
      expect(await repos.creditRepo.pendingReminders(b.scope, customerId)).toEqual([]);
      const [pending] = await repos.creditRepo.pendingReminders(a.scope, customerId);
      expect(pending).toBeDefined();
      // Withdrawn again: A's queue stays as the other cases expect it.
      await unwrap(db).update(approvals).set({ status: 'cancelled' }).where(eq(approvals.id, pending!.id));
    },
    reminderContact: async () => {
      const { customerId } = await anOverdueInvoice();
      await unwrap(db)
        .insert(contacts)
        .values({ tenantId: a.id, organizationId: customerId, name: 'A accounts', email: 'a@a.example' });
      expect(await repos.creditRepo.reminderContact(b.scope, customerId)).toBeNull();
      expect((await repos.creditRepo.reminderContact(a.scope, customerId))?.email).toBe('a@a.example');
    },
    applyBalances: async () => {
      const { number, invoiceId } = await anOverdueInvoice();
      expect(
        await repos.creditRepo.applyBalances(
          b.scope,
          [{ number, balanceMinor: 0, status: 'paid' }],
          new Date(),
        ),
      ).toBe(0);
      expect((await repos.creditRepo.invoicesByIds(a.scope, [invoiceId]))[0]?.balanceMinor).toBe(10_000);
    },
    markDisputed: async () => {
      const { invoiceId } = await anOverdueInvoice();
      await repos.creditRepo.markDisputed(b.scope, {
        invoiceIds: [invoiceId],
        now: new Date(),
        summary: 'x',
      });
      expect((await repos.creditRepo.invoicesByIds(a.scope, [invoiceId]))[0]?.status).toBe('overdue');
    },
    setPromise: async () => {
      const { customerId } = await anOverdueInvoice();
      await repos.creditRepo.setPromise(b.scope, customerId, '2099-01-01', new Date());
      const owing = await repos.creditRepo.customersOwing(a.scope);
      expect(owing.find((c) => c.id === customerId)?.promisedUntil).toBeNull();
    },
    setEscalated: async () => {
      const { customerId } = await anOverdueInvoice();
      await repos.creditRepo.setEscalated(b.scope, customerId, new Date(), new Date());
      const owing = await repos.creditRepo.customersOwing(a.scope);
      expect(owing.find((c) => c.id === customerId)?.escalatedAt).toBeNull();
    },
  },
  costControlRepo: {
    shipmentsToReview: async () => {
      const id = await aDeliveredShipment();
      expect(
        (await repos.costControlRepo.shipmentsToReview(b.scope, new Date())).some((s) => s.id === id),
      ).toBe(false);
      expect(
        (await repos.costControlRepo.shipmentsToReview(a.scope, new Date())).some((s) => s.id === id),
      ).toBe(true);
    },
    moneyInputs: async () => {
      const id = await aDeliveredShipment();
      expect(await repos.costControlRepo.moneyInputs(b.scope, id)).toBeNull();
      expect((await repos.costControlRepo.moneyInputs(a.scope, id))?.shipment.id).toBe(id);
    },
    saveMoneyReview: async () => {
      const id = await aDeliveredShipment();
      const review = {
        currency: 'AED',
        costTotalMinor: 1,
        billedTotalMinor: 2,
        marginMinor: 1,
        markupPercent: 100,
        grossMarginPercent: 50,
        unbilled: [],
        aboveQuote: [],
        belowFloor: false,
      };
      // B saving for A's shipment cannot write a row against it (composite foreign key).
      expect(
        await dbErrorText(
          repos.costControlRepo.saveMoneyReview(b.scope, {
            shipmentId: id,
            review,
            floorPercent: 10,
            now: new Date(),
          }),
        ),
      ).toMatch(/foreign key/);
    },
    shipmentMoney: async () => {
      const id = await aDeliveredShipment();
      await repos.costControlRepo.saveMoneyReview(a.scope, {
        shipmentId: id,
        review: {
          currency: 'AED',
          costTotalMinor: 1,
          billedTotalMinor: 2,
          marginMinor: 1,
          markupPercent: 100,
          grossMarginPercent: 50,
          unbilled: [],
          aboveQuote: [],
          belowFloor: false,
        },
        floorPercent: 10,
        now: new Date(),
      });
      expect((await repos.costControlRepo.shipmentMoney(b.scope, id)).financials).toBeNull();
      expect((await repos.costControlRepo.shipmentMoney(a.scope, id)).financials?.costTotalMinor).toBe(1);
    },
    billingDecisions: async () => {
      const id = await aDeliveredShipment();
      await unwrap(db)
        .insert(approvals)
        .values({
          tenantId: a.id,
          crewRoleKey: 'cost_controller',
          kind: 'bill_unbilled_cost',
          title: 'A billing',
          status: 'rejected',
          payload: {},
          originalPayload: {},
          requiredRole: 'staff',
          idempotencyKey: `bill_unbilled_cost:${id}:WAITING`,
          traceId: newTraceId(),
        });
      expect((await repos.costControlRepo.billingDecisions(b.scope, id)).size).toBe(0);
      expect((await repos.costControlRepo.billingDecisions(a.scope, id)).get('WAITING')?.status).toBe(
        'rejected',
      );
    },
    unbilledRecovered: async () => {
      expect(await repos.costControlRepo.unbilledRecovered(b.scope, new Date(0))).toBe(0);
    },
    billingContext: async () => {
      const id = await aDeliveredShipment();
      expect(
        await repos.costControlRepo.billingContext(b.scope, { shipmentId: id, customerInvoiceId: null }),
      ).toBeNull();
      expect(
        (await repos.costControlRepo.billingContext(a.scope, { shipmentId: id, customerInvoiceId: null }))
          ?.shipmentRef,
      ).toMatch(/^TC-/);
    },
  },
  customersRepo: {
    listCustomers: async () => {
      const { orgId } = await aWhatsAppContact();
      await unwrap(db)
        .update(organizations)
        .set({ roles: ['customer'] })
        .where(eq(organizations.id, orgId));
      const options = { today: new Date().toISOString().slice(0, 10), yearStart: new Date('2026-01-01') };
      expect((await repos.customersRepo.listCustomers(b.scope, options)).some((c) => c.id === orgId)).toBe(
        false,
      );
      expect((await repos.customersRepo.listCustomers(a.scope, options)).some((c) => c.id === orgId)).toBe(
        true,
      );
    },
    customerDetail: async () => {
      const { orgId } = await aWhatsAppContact();
      await unwrap(db)
        .update(organizations)
        .set({ roles: ['customer'] })
        .where(eq(organizations.id, orgId));
      const today = new Date().toISOString().slice(0, 10);
      expect(await repos.customersRepo.customerDetail(b.scope, orgId, today)).toBeNull();
      expect((await repos.customersRepo.customerDetail(a.scope, orgId, today))?.contacts).toHaveLength(1);
    },
    customerConversation: async () => {
      const { orgId, phone } = await aWhatsAppContact();
      await aWhatsAppMessage(phone);
      expect(await repos.customersRepo.customerConversation(b.scope, orgId)).toEqual([]);
      expect(await repos.customersRepo.customerConversation(a.scope, orgId)).toHaveLength(1);
    },
    updateCustomer: async () => {
      const { orgId } = await aWhatsAppContact();
      await unwrap(db)
        .update(organizations)
        .set({ roles: ['customer'] })
        .where(eq(organizations.id, orgId));
      const edit = {
        name: 'Renamed by B',
        emails: [],
        phones: [],
        preferredLanguage: 'en' as const,
        paymentTermsDays: 30,
      };
      expect(await repos.customersRepo.updateCustomer(b.scope, orgId, edit, new Date())).toBe(false);
      const [row] = await unwrap(db)
        .select({ name: organizations.name })
        .from(organizations)
        .where(eq(organizations.id, orgId));
      expect(row!.name).not.toBe('Renamed by B');
    },
  },
  conciergeRepo: {
    senderByPhone: async () => {
      const { phone, orgId } = await aWhatsAppContact();
      expect(await repos.conciergeRepo.senderByPhone(b.scope, phone)).toBeNull();
      expect((await repos.conciergeRepo.senderByPhone(a.scope, phone))?.organizationId).toBe(orgId);
    },
    optOut: async () => {
      const { phone, contactId } = await aWhatsAppContact();
      await repos.conciergeRepo.optOut(b.scope, phone, new Date());
      const [row] = await unwrap(db)
        .select({ at: contacts.optedOutAt })
        .from(contacts)
        .where(eq(contacts.id, contactId));
      expect(row!.at).toBeNull();
    },
    optedOutAt: async () => {
      const { phone } = await aWhatsAppContact();
      await repos.conciergeRepo.optOut(a.scope, phone, new Date());
      expect(await repos.conciergeRepo.optedOutAt(b.scope, phone)).toBeNull();
      expect(await repos.conciergeRepo.optedOutAt(a.scope, phone)).not.toBeNull();
    },
    partyShipmentRefs: async () => {
      const { orgId } = await aWhatsAppContact();
      await unwrap(db)
        .insert(shipments)
        .values({
          tenantId: a.id,
          ref: `TR-${crypto.randomUUID().slice(0, 6)}`,
          mode: 'air',
          direction: 'import',
          customerId: orgId,
          stage: 'closed',
        });
      expect(await repos.conciergeRepo.partyShipmentRefs(b.scope, orgId)).toEqual([]);
      expect(await repos.conciergeRepo.partyShipmentRefs(a.scope, orgId)).toHaveLength(1);
    },
    offTopicSince: async () => {
      const { phone } = await aWhatsAppContact();
      await unwrap(db)
        .insert(approvals)
        .values({
          tenantId: a.id,
          crewRoleKey: 'customer_service_officer',
          kind: 'send_whatsapp',
          title: 'Off topic',
          status: 'rejected',
          payload: { message: { channel: 'whatsapp', to: phone, body: 'x' } },
          originalPayload: {},
          evidence: { intent: 'other' },
          requiredRole: 'staff',
          idempotencyKey: `t:${crypto.randomUUID()}`,
          traceId: newTraceId(),
        });
      const since = new Date(Date.now() - 3_600_000);
      expect(await repos.conciergeRepo.offTopicSince(b.scope, phone, since)).toBe(0);
      expect(await repos.conciergeRepo.offTopicSince(a.scope, phone, since)).toBe(1);
    },
    markHandedOver: async () => {
      const { phone } = await aWhatsAppContact();
      const id = await aWhatsAppMessage(phone);
      await repos.conciergeRepo.setConversationState(a.scope, [id], 'needs_review');
      await repos.conciergeRepo.markHandedOver(b.scope, phone);
      const [row] = await unwrap(db)
        .select({ state: messages.conversationState })
        .from(messages)
        .where(eq(messages.id, id));
      expect(row!.state).toBe('needs_review');
    },
    partyShipments: async () => {
      const { orgId } = await aWhatsAppContact();
      await unwrap(db)
        .insert(shipments)
        .values({
          tenantId: a.id,
          ref: `TW-${crypto.randomUUID().slice(0, 6)}`,
          mode: 'air',
          direction: 'import',
          customerId: orgId,
        });
      expect(await repos.conciergeRepo.partyShipments(b.scope, orgId)).toEqual([]);
      expect(await repos.conciergeRepo.partyShipments(a.scope, orgId)).toHaveLength(1);
    },
    unanswered: async () => {
      const { phone } = await aWhatsAppContact();
      await aWhatsAppMessage(phone);
      expect(await repos.conciergeRepo.unanswered(b.scope, phone)).toEqual([]);
      expect(await repos.conciergeRepo.unanswered(a.scope, phone)).toHaveLength(1);
    },
    linkSender: async () => {
      const { phone, orgId, contactId } = await aWhatsAppContact();
      const id = await aWhatsAppMessage(phone);
      await repos.conciergeRepo.linkSender(b.scope, [id], { organizationId: orgId, contactId });
      const [row] = await unwrap(db)
        .select({ org: messages.organizationId })
        .from(messages)
        .where(eq(messages.id, id));
      expect(row!.org).toBeNull();
    },
    setConversationState: async () => {
      const { phone } = await aWhatsAppContact();
      const id = await aWhatsAppMessage(phone);
      await repos.conciergeRepo.setConversationState(b.scope, [id], 'closed');
      const [row] = await unwrap(db)
        .select({ state: messages.conversationState })
        .from(messages)
        .where(eq(messages.id, id));
      expect(row!.state).toBeNull();
    },
    lastInboundAt: async () => {
      const { phone } = await aWhatsAppContact();
      await aWhatsAppMessage(phone);
      expect(await repos.conciergeRepo.lastInboundAt(b.scope, phone)).toBeNull();
      expect(await repos.conciergeRepo.lastInboundAt(a.scope, phone)).not.toBeNull();
    },
    chatsSince: async () => {
      const { phone } = await aWhatsAppContact();
      const id = await aWhatsAppMessage(phone);
      await repos.conciergeRepo.setConversationState(a.scope, [id], 'open');
      const since = new Date(Date.now() - 60_000);
      const before = await repos.conciergeRepo.chatsSince(b.scope, since);
      const mine = await repos.conciergeRepo.chatsSince(a.scope, since);
      expect(mine.chats).toBeGreaterThanOrEqual(1);
      // B's count never includes A's chat: another of A's messages leaves it unchanged.
      const other = await aWhatsAppContact();
      await repos.conciergeRepo.setConversationState(a.scope, [await aWhatsAppMessage(other.phone)], 'open');
      expect(await repos.conciergeRepo.chatsSince(b.scope, since)).toEqual(before);
    },
    shipmentDocuments: async () => {
      const { orgId, phone } = await aWhatsAppContact();
      const [s] = await unwrap(db)
        .insert(shipments)
        .values({
          tenantId: a.id,
          ref: `TD-${crypto.randomUUID().slice(0, 6)}`,
          mode: 'air',
          direction: 'import',
          customerId: orgId,
        })
        .returning({ id: shipments.id });
      const [file] = await unwrap(db)
        .insert(files)
        .values({
          tenantId: a.id,
          storageKey: `a/${crypto.randomUUID()}.pdf`,
          filename: 'invoice.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 10,
          sha256: crypto.randomUUID(),
          source: 'whatsapp',
          messageId: await aWhatsAppMessage(phone),
        })
        .returning({ id: files.id });
      await unwrap(db)
        .insert(documents)
        .values({ tenantId: a.id, fileId: file!.id, shipmentId: s!.id, docType: 'customer_invoice' });
      expect(await repos.conciergeRepo.shipmentDocuments(b.scope, s!.id)).toEqual([]);
      expect(await repos.conciergeRepo.shipmentDocuments(a.scope, s!.id)).toMatchObject([
        { soleOnFile: true },
      ]);
    },
    customerContacts: async () => {
      const { orgId, phone } = await aWhatsAppContact();
      await unwrap(db)
        .update(organizations)
        .set({ roles: ['customer'] })
        .where(eq(organizations.id, orgId));
      expect(
        (await repos.conciergeRepo.customerContacts(b.scope, 500)).some((c) => c.whatsappPhone === phone),
      ).toBe(false);
      expect(
        (await repos.conciergeRepo.customerContacts(a.scope, 500)).some((c) => c.whatsappPhone === phone),
      ).toBe(true);
    },
    filesOfMessages: async () => {
      const { phone } = await aWhatsAppContact();
      const messageId = await aWhatsAppMessage(phone);
      await unwrap(db)
        .insert(files)
        .values({
          tenantId: a.id,
          storageKey: `a/${crypto.randomUUID()}.jpg`,
          filename: 'photo.jpg',
          mimeType: 'image/jpeg',
          sizeBytes: 10,
          sha256: crypto.randomUUID(),
          source: 'whatsapp',
          messageId,
        });
      expect(await repos.conciergeRepo.filesOfMessages(b.scope, [messageId])).toEqual([]);
      expect(await repos.conciergeRepo.filesOfMessages(a.scope, [messageId])).toHaveLength(1);
    },
  },
  salesRepo: {
    followupCandidates: async () => {
      const number = `QS-${crypto.randomUUID().slice(0, 6)}`;
      await unwrap(db).insert(quotes).values({ tenantId: a.id, number, status: 'sent', sentAt: new Date() });
      expect((await repos.salesRepo.followupCandidates(b.scope)).map((q) => q.number)).not.toContain(number);
      expect((await repos.salesRepo.followupCandidates(a.scope)).map((q) => q.number)).toContain(number);
    },
    expireSentQuotes: async () => {
      const [q] = await unwrap(db)
        .insert(quotes)
        .values({
          tenantId: a.id,
          number: `QE-${crypto.randomUUID().slice(0, 6)}`,
          status: 'sent',
          validUntil: '2020-01-01',
        })
        .returning({ id: quotes.id });
      await repos.salesRepo.expireSentQuotes(b.scope, '2030-01-01', new Date());
      const [row] = await unwrap(db)
        .select({ status: quotes.status })
        .from(quotes)
        .where(eq(quotes.id, q!.id));
      expect(row!.status).toBe('sent');
    },
    quoteForReply: async () => {
      const number = `QR-${crypto.randomUUID().slice(0, 6)}`;
      await unwrap(db).insert(quotes).values({ tenantId: a.id, number, status: 'sent' });
      expect(
        await repos.salesRepo.quoteForReply(b.scope, {
          threadId: null,
          organizationId: null,
          numbers: [number],
        }),
      ).toBeNull();
      expect(
        (
          await repos.salesRepo.quoteForReply(a.scope, {
            threadId: null,
            organizationId: null,
            numbers: [number],
          })
        )?.number,
      ).toBe(number);
    },
    setSuggestedOutcome: async () => {
      const [q] = await unwrap(db)
        .insert(quotes)
        .values({ tenantId: a.id, number: `QG-${crypto.randomUUID().slice(0, 6)}`, status: 'sent' })
        .returning({ id: quotes.id });
      await repos.salesRepo.setSuggestedOutcome(
        b.scope,
        q!.id,
        {
          outcome: 'won',
          optionIndex: 0,
          reason: null,
          quote: null,
          messageId: crypto.randomUUID(),
          at: new Date().toISOString(),
        },
        new Date(),
      );
      const [row] = await unwrap(db)
        .select({ s: quotes.suggestedOutcome })
        .from(quotes)
        .where(eq(quotes.id, q!.id));
      expect(row!.s).toBeNull();
    },
    snoozeFollowups: async () => {
      const [q] = await unwrap(db)
        .insert(quotes)
        .values({ tenantId: a.id, number: `QZ-${crypto.randomUUID().slice(0, 6)}`, status: 'sent' })
        .returning({ id: quotes.id });
      await repos.salesRepo.snoozeFollowups(b.scope, q!.id, new Date(Date.now() + 86_400_000), new Date());
      const [row] = await unwrap(db)
        .select({ s: quotes.followupSnoozedUntil })
        .from(quotes)
        .where(eq(quotes.id, q!.id));
      expect(row!.s).toBeNull();
    },
    cancelPendingFollowups: async () => {
      const [q] = await unwrap(db)
        .insert(quotes)
        .values({ tenantId: a.id, number: `QF-${crypto.randomUUID().slice(0, 6)}`, status: 'sent' })
        .returning({ id: quotes.id });
      expect(await repos.salesRepo.cancelPendingFollowups(b.scope, q!.id, 'x', new Date())).toBe(0);
    },
    customerShipments: async () => {
      const [org] = await unwrap(db)
        .insert(organizations)
        .values({
          tenantId: a.id,
          name: 'A shipper customer',
          nameNormalized: 'a shipper customer',
          kind: 'customer',
        })
        .returning({ id: organizations.id });
      await unwrap(db)
        .insert(shipments)
        .values({
          tenantId: a.id,
          ref: `TA-${crypto.randomUUID().slice(0, 6)}`,
          mode: 'air',
          direction: 'export',
          customerId: org!.id,
          bookedAt: new Date(),
        });
      const since = new Date(Date.now() - 86_400_000);
      expect(
        (await repos.salesRepo.customerShipments(b.scope, since)).some((x) => x.organizationId === org!.id),
      ).toBe(false);
      expect(
        (await repos.salesRepo.customerShipments(a.scope, since)).some((x) => x.organizationId === org!.id),
      ).toBe(true);
    },
    revenueByCustomer: async () => {
      const [org] = await unwrap(db)
        .insert(organizations)
        .values({ tenantId: a.id, name: 'A paying one', nameNormalized: 'a paying one', kind: 'customer' })
        .returning({ id: organizations.id });
      await unwrap(db)
        .insert(customerInvoices)
        .values({
          tenantId: a.id,
          number: `AR-${crypto.randomUUID().slice(0, 6)}`,
          customerId: org!.id,
          issueDate: '2026-10-01',
          dueDate: '2026-10-31',
          currency: 'AED',
          totalMinor: 500_000,
          balanceMinor: 500_000,
        });
      expect((await repos.salesRepo.revenueByCustomer(b.scope, '2026-01-01', 'AED')).has(org!.id)).toBe(
        false,
      );
      expect((await repos.salesRepo.revenueByCustomer(a.scope, '2026-01-01', 'AED')).get(org!.id)).toBe(
        500_000,
      );
    },
    latestCheckins: async () => {
      const [org] = await unwrap(db)
        .insert(organizations)
        .values({ tenantId: a.id, name: 'A quiet one', nameNormalized: 'a quiet one', kind: 'customer' })
        .returning({ id: organizations.id });
      await repos.salesRepo.createCheckin(a.scope, checkinInput(org!.id));
      expect((await repos.salesRepo.latestCheckins(b.scope)).has(org!.id)).toBe(false);
      expect((await repos.salesRepo.latestCheckins(a.scope)).has(org!.id)).toBe(true);
    },
    createCheckin: async () => {
      const [org] = await unwrap(db)
        .insert(organizations)
        .values({ tenantId: a.id, name: 'A quiet two', nameNormalized: 'a quiet two', kind: 'customer' })
        .returning({ id: organizations.id });
      // B cannot suggest a check-in for A's customer.
      expect(await dbErrorText(repos.salesRepo.createCheckin(b.scope, checkinInput(org!.id)))).toMatch(
        /foreign key/,
      );
    },
    openCheckins: async () => {
      const [org] = await unwrap(db)
        .insert(organizations)
        .values({ tenantId: a.id, name: 'A quiet three', nameNormalized: 'a quiet three', kind: 'customer' })
        .returning({ id: organizations.id });
      await repos.salesRepo.createCheckin(a.scope, checkinInput(org!.id));
      expect((await repos.salesRepo.openCheckins(b.scope)).some((c) => c.organizationId === org!.id)).toBe(
        false,
      );
      expect((await repos.salesRepo.openCheckins(a.scope)).some((c) => c.organizationId === org!.id)).toBe(
        true,
      );
    },
    getCheckin: async () => {
      const [org] = await unwrap(db)
        .insert(organizations)
        .values({ tenantId: a.id, name: 'A quiet four', nameNormalized: 'a quiet four', kind: 'customer' })
        .returning({ id: organizations.id });
      const id = await repos.salesRepo.createCheckin(a.scope, checkinInput(org!.id));
      expect(await repos.salesRepo.getCheckin(b.scope, id!)).toBeNull();
      expect((await repos.salesRepo.getCheckin(a.scope, id!))?.organizationId).toBe(org!.id);
    },
    closeCheckin: async () => {
      const [org] = await unwrap(db)
        .insert(organizations)
        .values({ tenantId: a.id, name: 'A quiet five', nameNormalized: 'a quiet five', kind: 'customer' })
        .returning({ id: organizations.id });
      const id = await repos.salesRepo.createCheckin(a.scope, checkinInput(org!.id));
      expect(await repos.salesRepo.closeCheckin(b.scope, id!, { status: 'dismissed', now: new Date() })).toBe(
        false,
      );
      expect((await repos.salesRepo.getCheckin(a.scope, id!))?.status).toBe('suggested');
    },
    followupsDrafted: async () => {
      const since = new Date(Date.now() - 60_000);
      await unwrap(db).insert(approvals).values({
        tenantId: a.id,
        crewRoleKey: 'sales_coordinator',
        kind: 'send_followup',
        title: 'A follow-up',
        status: 'rejected',
        payload: {},
        originalPayload: {},
        idempotencyKey: crypto.randomUUID(),
        traceId: newTraceId(),
      });
      const before = await repos.salesRepo.followupsDrafted(b.scope, since);
      expect(await repos.salesRepo.followupsDrafted(a.scope, since)).toBeGreaterThan(0);
      expect(before).toBe(0);
    },
  },
  pricingRepo: {
    ratesByIds: async () => {
      const [rate] = await unwrap(db)
        .select({ id: rates.id })
        .from(rates)
        .where(eq(rates.tenantId, a.id))
        .limit(1);
      if (rate) expect(await repos.pricingRepo.ratesByIds(b.scope, [rate.id])).toEqual([]);
      expect(await repos.pricingRepo.ratesByIds(b.scope, [])).toEqual([]);
    },
    ratesForLane: async () => {
      const [sheet] = await unwrap(db)
        .insert(rateSheets)
        .values({ tenantId: a.id, name: 'A air', mode: 'air', currency: 'AED', status: 'active' })
        .returning({ id: rateSheets.id });
      await unwrap(db)
        .insert(rates)
        .values({
          tenantId: a.id,
          rateSheetId: sheet!.id,
          mode: 'air',
          originCode: 'AEDXB',
          destinationCode: 'DEFRA',
          unit: 'per_kg',
          breaks: [{ minQty: 0, priceMinor: 900 }],
          currency: 'AED',
          validFrom: '2026-10-01',
          validTo: '2026-10-31',
        });
      const lane = { mode: 'air' as const, origins: ['AEDXB'], destinations: ['DEFRA'] };
      expect(await repos.pricingRepo.ratesForLane(b.scope, lane)).toEqual([]);
      expect(await repos.pricingRepo.ratesForLane(a.scope, lane)).toHaveLength(1);
    },
    localChargesAt: async () => {
      await unwrap(db).insert(localCharges).values({
        tenantId: a.id,
        locationCode: 'AEDXB',
        mode: 'air',
        direction: 'export',
        code: 'DOC',
        name: 'A handling',
        basis: 'per_shipment',
        amountMinor: 35_000,
        currency: 'AED',
        vatCategory: 'zero',
      });
      const at = { mode: 'air' as const, locations: ['AEDXB'] };
      expect(await repos.pricingRepo.localChargesAt(b.scope, at)).toEqual([]);
      expect((await repos.pricingRepo.localChargesAt(a.scope, at)).map((c) => c.name)).toContain(
        'A handling',
      );
    },
    marginRulesOf: async () => {
      await unwrap(db).insert(marginRules).values({ tenantId: a.id, scope: 'default', markupValue: 14 });
      expect(await repos.pricingRepo.marginRulesOf(b.scope)).toEqual([]);
      expect((await repos.pricingRepo.marginRulesOf(a.scope)).length).toBeGreaterThan(0);
    },
    listRateSheets: async () => {
      await repos.pricingRepo.createRateSheet(a.scope, {
        name: 'A list sheet',
        carrierId: null,
        mode: 'road',
        currency: 'AED',
        validFrom: '2026-10-01',
        validTo: null,
        fileId: null,
        uploadedBy: null,
      });
      expect((await repos.pricingRepo.listRateSheets(b.scope)).map((s) => s.name)).not.toContain(
        'A list sheet',
      );
      expect((await repos.pricingRepo.listRateSheets(a.scope)).map((s) => s.name)).toContain('A list sheet');
    },
    sheetRates: async () => {
      const id = await repos.pricingRepo.createRateSheet(a.scope, {
        name: 'A rows sheet',
        carrierId: null,
        mode: 'sea_fcl',
        currency: 'USD',
        validFrom: '2026-10-01',
        validTo: null,
        fileId: null,
        uploadedBy: null,
      });
      const row = (destinationCode: string) => ({
        tenantId: a.id,
        rateSheetId: id,
        mode: 'sea_fcl' as const,
        originCode: 'AEJEA',
        destinationCode,
        unit: 'per_40hc' as const,
        breaks: [{ minQty: 0, priceMinor: 145_000 }],
        currency: 'USD',
        validFrom: '2026-10-01',
        validTo: '2026-12-31',
      });
      await unwrap(db)
        .insert(rates)
        .values([row('NLRTM'), row('INNSA')]);
      const page = { limit: 50, offset: 0 };
      expect(await repos.pricingRepo.sheetRates(b.scope, id, page)).toEqual({ rows: [], total: 0 });
      const all = await repos.pricingRepo.sheetRates(a.scope, id, page);
      expect(all.total).toBe(2);
      expect(all.rows.map((r) => r.destinationCode)).toEqual(['INNSA', 'NLRTM']);
      // By code, by a place's name through its codes, and a search that matches nothing.
      expect((await repos.pricingRepo.sheetRates(a.scope, id, { ...page, search: 'innsa' })).total).toBe(1);
      expect(
        (
          await repos.pricingRepo.sheetRates(a.scope, id, {
            ...page,
            search: 'Rotterdam',
            placeCodes: ['NLRTM'],
          })
        ).rows[0]?.destinationCode,
      ).toBe('NLRTM');
      expect((await repos.pricingRepo.sheetRates(a.scope, id, { ...page, search: '50%' })).total).toBe(0);
      expect((await repos.pricingRepo.sheetRates(a.scope, id, { limit: 1, offset: 1 })).rows).toHaveLength(1);
    },
    getRateSheet: async () => {
      const id = await repos.pricingRepo.createRateSheet(a.scope, {
        name: 'A get sheet',
        carrierId: null,
        mode: 'air',
        currency: 'AED',
        validFrom: '2026-10-01',
        validTo: null,
        fileId: null,
        uploadedBy: null,
      });
      expect(await repos.pricingRepo.getRateSheet(b.scope, id)).toBeNull();
      expect((await repos.pricingRepo.getRateSheet(a.scope, id))?.name).toBe('A get sheet');
    },
    importEmailedSheets: async () => {
      const [file] = await unwrap(db)
        .insert(files)
        .values({
          tenantId: a.id,
          storageKey: `a/${newTraceId()}.xlsx`,
          filename: 'A rates.xlsx',
          mimeType: 'application/octet-stream',
          sizeBytes: 1,
          sha256: newTraceId(),
          source: 'email_attachment',
        })
        .returning({ id: files.id });
      const sheets = [
        {
          name: 'B sheet',
          mode: 'air' as const,
          currency: 'USD',
          validFrom: '2026-11-01',
          validTo: '2026-12-31',
          lanes: 1,
          rates: [
            {
              originCode: 'AEDXB',
              destinationCode: 'DEFRA',
              viaCode: null,
              carrierName: null,
              service: 'direct',
              routing: null,
              transitDays: null,
              unit: 'per_kg' as const,
              breaks: [{ minQty: 0, priceMinor: 420 }],
              minChargeMinor: null,
              currency: 'USD',
              surcharges: [],
              validFrom: '2026-11-01',
              validTo: '2026-12-31',
            },
          ],
        },
      ];
      // B cannot attach its sheet to A's file.
      expect(
        await dbErrorText(
          repos.pricingRepo.importEmailedSheets(b.scope, { fileId: file!.id, uploadedBy: null, sheets }),
        ),
      ).toMatch(/tenant|foreign key|violat/i);
      const [aSheets] = await unwrap(db)
        .select({ n: sql<number>`count(*)::int` })
        .from(rateSheets)
        .where(eq(rateSheets.fileId, file!.id));
      expect(aSheets!.n).toBe(0);
    },
    createRateSheet: async () => {
      const [carrier] = await unwrap(db)
        .insert(organizations)
        .values({ tenantId: a.id, name: 'A carrier', nameNormalized: 'a carrier', kind: 'carrier' })
        .returning({ id: organizations.id });
      // B cannot point its sheet at A's carrier.
      expect(
        await dbErrorText(
          repos.pricingRepo.createRateSheet(b.scope, {
            name: 'B sheet',
            carrierId: carrier!.id,
            mode: 'air',
            currency: 'AED',
            validFrom: '2026-10-01',
            validTo: null,
            fileId: null,
            uploadedBy: null,
          }),
        ),
      ).toMatch(/foreign key/);
    },
    activateRateSheet: async () => {
      const id = await repos.pricingRepo.createRateSheet(a.scope, {
        name: 'A activate sheet',
        carrierId: null,
        mode: 'air',
        currency: 'AED',
        validFrom: '2026-10-01',
        validTo: null,
        fileId: null,
        uploadedBy: null,
      });
      const input = { rates: [], errors: [], routeCount: 0, mappingTemplateId: null };
      await expect(repos.pricingRepo.activateRateSheet(b.scope, id, input)).rejects.toThrow(/not found/);
      expect((await repos.pricingRepo.getRateSheet(a.scope, id))?.status).toBe('importing');
      await repos.pricingRepo.activateRateSheet(a.scope, id, input);
      expect((await repos.pricingRepo.getRateSheet(a.scope, id))?.status).toBe('active');
    },
    templateBySignature: async () => {
      await repos.pricingRepo.saveTemplate(a.scope, {
        name: 'A format',
        carrierId: null,
        headerSignature: 'a-only|signature',
        mapping: { 0: 'origin' },
      });
      expect(await repos.pricingRepo.templateBySignature(b.scope, 'a-only|signature')).toBeNull();
      expect((await repos.pricingRepo.templateBySignature(a.scope, 'a-only|signature'))?.name).toBe(
        'A format',
      );
    },
    expireRateSheet: async () => {
      const sheet = (scope: typeof a.scope, name: string) =>
        repos.pricingRepo.createRateSheet(scope, {
          name,
          carrierId: null,
          mode: 'road',
          currency: 'AED',
          validFrom: '2026-10-01',
          validTo: null,
          fileId: null,
          uploadedBy: null,
        });
      const input = { rates: [], errors: [], routeCount: 0, mappingTemplateId: null };
      const id = await sheet(a.scope, 'A live');
      await repos.pricingRepo.activateRateSheet(a.scope, id, input);
      expect(await repos.pricingRepo.expireRateSheet(b.scope, id)).toBe(false);
      // B naming A's sheet as the one it replaces leaves it alone.
      const bs = await sheet(b.scope, 'B replacing');
      await repos.pricingRepo.activateRateSheet(b.scope, bs, { ...input, replacesId: id });
      expect((await repos.pricingRepo.getRateSheet(a.scope, id))?.status).toBe('active');
      expect(await repos.pricingRepo.expireRateSheet(a.scope, id)).toBe(true);
    },
    markRateSheetFailed: async () => {
      const id = await repos.pricingRepo.createRateSheet(a.scope, {
        name: 'A importing',
        carrierId: null,
        mode: 'road',
        currency: 'AED',
        validFrom: '2026-10-01',
        validTo: null,
        fileId: null,
        uploadedBy: null,
      });
      await repos.pricingRepo.markRateSheetFailed(b.scope, id);
      expect((await repos.pricingRepo.getRateSheet(a.scope, id))?.status).toBe('importing');
    },
    listTemplates: async () => {
      await repos.pricingRepo.saveTemplate(a.scope, {
        name: 'A list format',
        carrierId: null,
        headerSignature: 'a-list|signature',
        mapping: {},
      });
      expect((await repos.pricingRepo.listTemplates(b.scope)).map((t) => t.name)).not.toContain(
        'A list format',
      );
      expect((await repos.pricingRepo.listTemplates(a.scope)).map((t) => t.name)).toContain('A list format');
    },
    deleteTemplate: async () => {
      const id = await repos.pricingRepo.saveTemplate(a.scope, {
        name: 'A kept format',
        carrierId: null,
        headerSignature: 'a-kept|signature',
        mapping: {},
      });
      expect(await repos.pricingRepo.deleteTemplate(b.scope, id)).toBe(false);
      expect((await repos.pricingRepo.listTemplates(a.scope)).some((t) => t.id === id)).toBe(true);
      expect(await repos.pricingRepo.deleteTemplate(a.scope, id)).toBe(true);
    },
    saveTemplate: async () => {
      await repos.pricingRepo.saveTemplate(b.scope, {
        name: 'B format',
        carrierId: null,
        headerSignature: 'b-only|signature',
        mapping: {},
      });
      expect(await repos.pricingRepo.templateBySignature(a.scope, 'b-only|signature')).toBeNull();
    },
    listLocalCharges: async () => {
      await repos.pricingRepo.saveLocalCharge(a.scope, null, {
        locationCode: 'AESHJ',
        mode: 'road',
        direction: 'export',
        code: 'AONLY',
        name: 'A only charge',
        basis: 'per_shipment',
        amountMinor: 10_000,
        minChargeMinor: null,
        currency: 'AED',
        vatCategory: 'standard',
        active: true,
      });
      expect((await repos.pricingRepo.listLocalCharges(b.scope)).map((c) => c.code)).not.toContain('AONLY');
      expect((await repos.pricingRepo.listLocalCharges(a.scope)).map((c) => c.code)).toContain('AONLY');
    },
    saveLocalCharge: async () => {
      const charge = {
        locationCode: 'AEAUH',
        mode: 'air' as const,
        direction: 'import' as const,
        code: 'ASAVE',
        name: 'A charge',
        basis: 'per_shipment' as const,
        amountMinor: 20_000,
        minChargeMinor: null,
        currency: 'AED',
        vatCategory: 'standard' as const,
        active: true,
      };
      const id = await repos.pricingRepo.saveLocalCharge(a.scope, null, charge);
      await expect(
        repos.pricingRepo.saveLocalCharge(b.scope, id, { ...charge, amountMinor: 1 }),
      ).rejects.toThrow(/not found/);
      const mine = (await repos.pricingRepo.listLocalCharges(a.scope)).find((c) => c.id === id);
      expect(mine?.amountMinor).toBe(20_000);
    },
    deleteLocalCharge: async () => {
      const id = await repos.pricingRepo.saveLocalCharge(a.scope, null, {
        locationCode: 'AEAUH',
        mode: 'air',
        direction: 'export',
        code: 'ADEL',
        name: 'A charge to keep',
        basis: 'per_shipment',
        amountMinor: 5_000,
        minChargeMinor: null,
        currency: 'AED',
        vatCategory: 'standard',
        active: true,
      });
      expect(await repos.pricingRepo.deleteLocalCharge(b.scope, id)).toBe(false);
      expect((await repos.pricingRepo.listLocalCharges(a.scope)).some((c) => c.id === id)).toBe(true);
    },
    listMarginRules: async () => {
      await unwrap(db)
        .insert(marginRules)
        .values({ tenantId: a.id, scope: 'mode', mode: 'road', markupValue: 21 });
      expect((await repos.pricingRepo.listMarginRules(b.scope)).some((r) => r.markupValue === 21)).toBe(
        false,
      );
      expect((await repos.pricingRepo.listMarginRules(a.scope)).some((r) => r.markupValue === 21)).toBe(true);
    },
    saveMarginRule: async () => {
      const rule = {
        scope: 'mode' as const,
        mode: 'sea_lcl' as const,
        customerId: null,
        originCode: null,
        destinationCode: null,
        markupType: 'percent' as const,
        markupValue: 17,
        floorPercent: null,
        minMarginMinor: null,
        priority: 0,
      };
      const id = await repos.pricingRepo.saveMarginRule(a.scope, null, rule);
      await expect(
        repos.pricingRepo.saveMarginRule(b.scope, id, { ...rule, markupValue: 1 }),
      ).rejects.toThrow(/not found/);
      // B cannot give A's customer a rule.
      const [customer] = await unwrap(db)
        .insert(organizations)
        .values({ tenantId: a.id, name: 'A customer', nameNormalized: 'a customer', kind: 'customer' })
        .returning({ id: organizations.id });
      expect(
        await dbErrorText(
          repos.pricingRepo.saveMarginRule(b.scope, null, {
            ...rule,
            scope: 'customer',
            mode: null,
            customerId: customer!.id,
          }),
        ),
      ).toMatch(/foreign key/);
      expect((await repos.pricingRepo.listMarginRules(a.scope)).find((r) => r.id === id)?.markupValue).toBe(
        17,
      );
    },
    deleteMarginRule: async () => {
      const [rule] = await unwrap(db)
        .insert(marginRules)
        .values({ tenantId: a.id, scope: 'mode', mode: 'air', markupValue: 19 })
        .returning({ id: marginRules.id });
      expect(await repos.pricingRepo.deleteMarginRule(b.scope, rule!.id)).toBe(false);
      expect((await repos.pricingRepo.listMarginRules(a.scope)).some((r) => r.id === rule!.id)).toBe(true);
    },
  },
  approvalContextRepo: {
    supplierInvoicesByIds: async () => {
      const [inv] = await unwrap(db)
        .insert(supplierInvoices)
        .values({ tenantId: a.id, invoiceNumber: 'A-INV', currency: 'AED' })
        .returning({ id: supplierInvoices.id });
      expect(await repos.approvalContextRepo.supplierInvoicesByIds(b.scope, [inv!.id])).toEqual([]);
      expect(
        (await repos.approvalContextRepo.supplierInvoicesByIds(a.scope, [inv!.id]))[0]?.invoiceNumber,
      ).toBe('A-INV');
    },
    requirementById: async () => {
      const [req] = await unwrap(db)
        .select({ id: documentRequirements.id })
        .from(documentRequirements)
        .where(eq(documentRequirements.tenantId, a.id))
        .limit(1);
      expect(await repos.approvalContextRepo.requirementById(b.scope, req!.id)).toBeNull();
      expect(await repos.approvalContextRepo.requirementById(a.scope, req!.id)).not.toBeNull();
    },
    checksByIds: async () => {
      const [c] = await unwrap(db)
        .select({ id: checks.id })
        .from(checks)
        .where(eq(checks.tenantId, a.id))
        .limit(1);
      expect(await repos.approvalContextRepo.checksByIds(b.scope, [c!.id])).toEqual([]);
      expect(await repos.approvalContextRepo.checksByIds(a.scope, [c!.id])).toHaveLength(1);
    },
    shipmentRefs: async () => {
      expect(await repos.approvalContextRepo.shipmentRefs(b.scope, [aShipmentId])).toEqual([]);
      expect((await repos.approvalContextRepo.shipmentRefs(a.scope, [aShipmentId]))[0]?.ref).toBe(
        aShipmentRef,
      );
    },
    customerMessageSince: async () => {
      expect(await repos.approvalContextRepo.customerMessageSince(b.scope, aOrgId, new Date(0))).toBeNull();
    },
    messageForLinking: async () => {
      expect(await repos.approvalContextRepo.messageForLinking(b.scope, crypto.randomUUID())).toBeNull();
    },
  },
  approvalsRepo: {
    decidedForSubject: async () => {
      const subjectId = crypto.randomUUID();
      await unwrap(db)
        .insert(approvals)
        .values({
          tenantId: a.id,
          crewRoleKey: 'pricing_officer',
          kind: 'send_quote',
          title: 'A quote',
          status: 'executed',
          payload: {},
          originalPayload: {},
          evidence: {},
          subjectType: 'quote',
          subjectId,
          idempotencyKey: `a-${subjectId}`,
          traceId: newTraceId(),
        } as never);
      const input = { subjectType: 'quote', subjectId, kind: 'send_quote' as const };
      // Executed is done, not waiting: only approved or executing count.
      expect(await repos.approvalsRepo.decidedForSubject(a.scope, input)).toBe(false);
      await unwrap(db)
        .update(approvals)
        .set({ status: 'approved' })
        .where(eq(approvals.subjectId, subjectId));
      expect(await repos.approvalsRepo.decidedForSubject(a.scope, input)).toBe(true);
      expect(await repos.approvalsRepo.decidedForSubject(b.scope, input)).toBe(false);
      await unwrap(db)
        .update(approvals)
        .set({ status: 'cancelled' })
        .where(eq(approvals.subjectId, subjectId));
    },
    pendingForSubject: async () => {
      const subjectId = crypto.randomUUID();
      await unwrap(db)
        .insert(approvals)
        .values({
          tenantId: a.id,
          crewRoleKey: 'pricing_officer',
          kind: 'send_quote',
          title: 'A quote',
          payload: {},
          originalPayload: {},
          evidence: {},
          subjectType: 'quote',
          subjectId,
          idempotencyKey: `a-${subjectId}`,
          traceId: newTraceId(),
        } as never);
      const input = { subjectType: 'quote', subjectId, kind: 'send_quote' as const };
      expect(await repos.approvalsRepo.pendingForSubject(a.scope, input)).not.toBeNull();
      expect(await repos.approvalsRepo.pendingForSubject(b.scope, input)).toBeNull();
      // Withdrawn again: other cases count A's pending approvals.
      await unwrap(db)
        .update(approvals)
        .set({ status: 'cancelled' })
        .where(eq(approvals.subjectId, subjectId));
    },
    escalateApproval: async () => {
      expect(
        await repos.approvalsRepo.escalateApproval(b.scope, {
          id: aApprovalId,
          toUserId: b.owner.id,
          note: 'B',
          byName: 'B',
          byUserId: crypto.randomUUID(),
          now: new Date(),
        }),
      ).toBeNull();
      expect((await repos.approvalsRepo.getApproval(a.scope, aApprovalId))?.assignedUserId).toBeNull();
    },
    replacePendingDraft: async () => {
      expect(
        await repos.approvalsRepo.replacePendingDraft(b.scope, {
          id: aApprovalId,
          payload: { b: true },
          evidence: {},
          now: new Date(),
        }),
      ).toBe(false);
      expect((await repos.approvalsRepo.getApproval(a.scope, aApprovalId))?.payload).toEqual({});
    },
    pendingQueue: async () => {
      expect((await repos.approvalsRepo.pendingQueue(b.scope)).some((p) => p.id === aApprovalId)).toBe(false);
      expect((await repos.approvalsRepo.pendingQueue(a.scope)).map((p) => p.title)).toContain('A only');
    },
    createApproval: async () => {
      // Natural keys are per tenant: B may use A's key, and A's approval is untouched.
      const r = await repos.approvalsRepo.createApproval(
        b.scope,
        {
          crewRoleKey: 'operations_coordinator',
          kind: 'link_message',
          title: 'B only',
          payload: { messageId: crypto.randomUUID(), candidateShipmentIds: [] },
          idempotencyKey: `iso-${a.id}`,
        },
        { rules: DEFAULT_RULES, now: new Date() },
      );
      expect(r.created).toBe(true);
      expect(r.id).not.toBe(aApprovalId);
      await repos.approvalsRepo.cancelApproval(b.scope, r.id, 'isolation test', new Date());
    },
    getApproval: async () => {
      expect(await repos.approvalsRepo.getApproval(b.scope, aApprovalId)).toBeNull();
      expect((await repos.approvalsRepo.getApproval(a.scope, aApprovalId))?.title).toBe('A only');
    },
    approveApproval: async () => {
      const user = { id: b.owner.id, name: 'B', role: 'owner' as const, approvalLimitMinor: null };
      expect(
        await repos.approvalsRepo.approveApproval(b.scope, {
          id: aApprovalId,
          user,
          rules: DEFAULT_RULES,
          now: new Date(),
          timeZone: TZ,
        }),
      ).toMatchObject({ ok: false, code: 'not_found' });
    },
    rejectApproval: async () => {
      const user = { id: b.owner.id, name: 'B', role: 'owner' as const, approvalLimitMinor: null };
      expect(
        await repos.approvalsRepo.rejectApproval(b.scope, {
          id: aApprovalId,
          user,
          reason: 'not_needed',
          note: null,
          rules: DEFAULT_RULES,
          now: new Date(),
          timeZone: TZ,
        }),
      ).toMatchObject({ ok: false, code: 'not_found' });
    },
    cancelApproval: async () => {
      expect(await repos.approvalsRepo.cancelApproval(b.scope, aApprovalId, 'x', new Date())).toBe(false);
      expect((await repos.approvalsRepo.getApproval(a.scope, aApprovalId))?.status).toBe('pending');
    },
    claimForExecution: async () =>
      expect(await repos.approvalsRepo.claimForExecution(b.scope, aApprovalId, new Date())).toBeNull(),
    markExecuted: async () => {
      await repos.approvalsRepo.markExecuted(b.scope, aApprovalId, {}, new Date(), 'x');
      expect((await repos.approvalsRepo.getApproval(a.scope, aApprovalId))?.status).toBe('pending');
    },
    cancelAtExecution: async () => {
      await repos.approvalsRepo.cancelAtExecution(b.scope, aApprovalId, 'x', new Date());
      expect((await repos.approvalsRepo.getApproval(a.scope, aApprovalId))?.status).toBe('pending');
    },
    markCopiedAtExecution: async () => {
      await repos.approvalsRepo.markCopiedAtExecution(b.scope, aApprovalId, new Date());
      expect((await repos.approvalsRepo.getApproval(a.scope, aApprovalId))?.status).toBe('pending');
    },
    HAND_SEND_READY: async () => {
      // A constant: no database.
      expect(repos.approvalsRepo.HAND_SEND_READY.handSend.sentAt).toBeNull();
    },
    handSendOf: async () => {
      // Pure: reads one approval's execution result.
      expect(repos.approvalsRepo.handSendOf(null)).toBeNull();
    },
    markReadyForHandSend: async () => {
      await repos.approvalsRepo.markReadyForHandSend(b.scope, aApprovalId, new Date());
      expect((await repos.approvalsRepo.getApproval(a.scope, aApprovalId))?.status).toBe('pending');
    },
    markHandSent: async () => {
      const result = await repos.approvalsRepo.markHandSent(b.scope, {
        id: aApprovalId,
        user: { id: b.owner.id, name: 'B' },
        now: new Date(),
      });
      expect(result.ok).toBe(false);
      expect((await repos.approvalsRepo.getApproval(a.scope, aApprovalId))?.status).toBe('pending');
    },
    failedChecksOf: async () => {
      const approval = await repos.approvalsRepo.getApproval(a.scope, aApprovalId);
      expect(await repos.approvalsRepo.failedChecksOf(b.scope, approval!)).toEqual([]);
    },
    markBounced: async () => {
      expect(await repos.approvalsRepo.markBounced(b.scope, aApprovalId, 'x', new Date())).toBeNull();
    },
    policyHistory: async () => {
      expect(await repos.approvalsRepo.policyHistory(b.scope, new Date(0))).not.toContainEqual(
        expect.objectContaining({ id: aApprovalId }),
      );
    },
    agingCandidates: async () => {
      const { quotes, chases } = await repos.approvalsRepo.agingCandidates(b.scope);
      expect([...quotes, ...chases].map((r) => r.id)).not.toContain(aApprovalId);
    },
    raisePriority: async () => {
      expect(await repos.approvalsRepo.raisePriority(b.scope, aApprovalId, 'urgent', new Date())).toBe(false);
    },
    holdExecution: async () => {
      await repos.approvalsRepo.holdExecution(b.scope, aApprovalId, 'Hijacked', new Date());
      const after = await repos.approvalsRepo.getApproval(a.scope, aApprovalId);
      expect(after?.executionError).not.toBe('Hijacked');
    },
    markExecutionFailed: async () => {
      await repos.approvalsRepo.markExecutionFailed(b.scope, aApprovalId, 'x', true, new Date());
      expect((await repos.approvalsRepo.getApproval(a.scope, aApprovalId))?.status).toBe('pending');
    },
    retryFailed: async () => {
      const user = { id: b.owner.id, name: 'B', role: 'owner' as const, approvalLimitMinor: null };
      expect(
        await repos.approvalsRepo.retryFailed(b.scope, {
          id: aApprovalId,
          user,
          rules: DEFAULT_RULES,
          now: new Date(),
          timeZone: 'Asia/Dubai',
        }),
      ).toMatchObject({ ok: false, code: 'not_found' });
    },
    sentMessages: async () =>
      expect(await repos.approvalsRepo.sentMessages(b.scope, aApprovalId)).toEqual([]),
    recordOutbound: async () =>
      // The composite foreign key refuses a B row pointing at A's approval.
      expect(
        repos.approvalsRepo.recordOutbound(b.scope, {
          approvalId: aApprovalId,
          seq: 0,
          channel: 'email',
          adapter: 'demo',
          externalId: null,
          status: 'sent',
          sentAt: new Date(),
        }),
      ).rejects.toThrow(),
    pendingForUser: async () => {
      const decider = { role: 'owner' as const, approvalLimitMinor: null };
      expect(await repos.approvalsRepo.pendingForUser(b.scope, decider, DEFAULT_RULES)).toEqual([]);
      expect(
        (await repos.approvalsRepo.pendingForUser(a.scope, decider, DEFAULT_RULES)).map((p) => p.title),
      ).toEqual(['A only']);
    },
  },
  metrics: {
    dailySnapshot: async () => {
      const today = new Date().toISOString().slice(0, 10);
      expect((await metricsModule.dailySnapshot(b.scope, today, 'UTC')).tasks).toBe(0);
    },
    tasksHandled: async () => {
      const day = { start: new Date(Date.now() - 3_600_000), end: new Date(Date.now() + 60_000) };
      expect(await metricsModule.tasksHandled(b.scope, day)).toBe(0);
      expect(await metricsModule.tasksHandled(a.scope, day)).toBe(1);
    },
    actionCounts: async () => {
      const day = { start: new Date(Date.now() - 3_600_000), end: new Date(Date.now() + 60_000) };
      // Each tenant's per-action counts add up to its own tasks (tasksHandled is tenant-tested above).
      const sum = (m: Map<string, number>) => [...m.values()].reduce((x, y) => x + y, 0);
      expect(sum(await metricsModule.actionCounts(a.scope, day))).toBe(
        await metricsModule.tasksHandled(a.scope, day),
      );
      expect(sum(await metricsModule.actionCounts(b.scope, day))).toBe(
        await metricsModule.tasksHandled(b.scope, day),
      );
    },
    decidedQuotes: async () => {
      const all = { start: new Date(0), end: new Date(Date.now() + 60_000) };
      const ofA = new Set((await metricsModule.decidedQuotes(a.scope, all)).map((q) => q.id));
      for (const q of await metricsModule.decidedQuotes(b.scope, all)) expect(ofA.has(q.id)).toBe(false);
    },
    moneyCatches: async () => {
      const all = { start: new Date(0), end: new Date(Date.now() + 60_000) };
      const ofA = (await metricsModule.moneyCatches(a.scope, all)).map((c) => c.href);
      for (const c of await metricsModule.moneyCatches(b.scope, all)) expect(ofA).not.toContain(c.href);
    },
    tasksByCrew: async () => {
      const day = { start: new Date(Date.now() - 3_600_000), end: new Date(Date.now() + 60_000) };
      expect((await metricsModule.tasksByCrew(b.scope, day)).size).toBe(0);
      expect((await metricsModule.tasksByCrew(a.scope, day)).get('operations_coordinator')).toBe(1);
    },
    crewWorking: async () => {
      const day = { start: new Date(Date.now() - 3_600_000), end: new Date(Date.now() + 1000) };
      expect(await metricsModule.crewWorking(b.scope, day)).toEqual({ hired: 2, working: 0, continuous: 2 });
      expect(await metricsModule.crewWorking(a.scope, day)).toEqual({ hired: 2, working: 1, continuous: 2 });
    },
    approvedWithoutEdits: async () =>
      expect(
        await metricsModule.approvedWithoutEdits(b.scope, {
          start: new Date(0),
          end: new Date(Date.now() + 60_000),
        }),
      ).toEqual({ unedited: 0, decided: 0, percent: null }),
    quoteRequestStats: async () =>
      expect(
        await metricsModule.quoteRequestStats(b.scope, {
          start: new Date(0),
          end: new Date(Date.now() + 60_000),
        }),
      ).toEqual({
        requests: 0,
        answered: 0,
        medianFirstReplySeconds: null,
        answeredWithin30: 0,
      }),
    checkedStats: async () => {
      const day = { start: new Date(Date.now() - 3_600_000), end: new Date(Date.now() + 60_000) };
      expect((await metricsModule.checkedStats(b.scope, day)).mismatches).toBe(0);
      expect((await metricsModule.checkedStats(a.scope, day)).mismatches).toBe(1);
    },
    reportFigures: async () => {
      const all = { start: new Date(0), end: new Date(Date.now() + 60_000) };
      const r = await metricsModule.reportFigures(b.scope, all, {
        timeZone: 'Asia/Dubai',
        followUp: {
          afterBusinessDays: 2,
          calendar: {
            timeZone: 'Asia/Dubai',
            workingDays: ['mon', 'tue', 'wed', 'thu', 'fri'],
            publicHolidays: [],
          },
        },
      });
      expect(r).toMatchObject({ tasks: 0, errorsCaughtMinor: 0 });
    },
    arrivalsBetween: async () => {
      const all = { start: new Date(0), end: new Date(Date.now() + 365 * 86_400_000) };
      expect(await metricsModule.arrivalsBetween(b.scope, all)).toBe(0);
    },
    briefFigures: async () => {
      const all = { start: new Date(0), end: new Date(Date.now() + 60_000) };
      expect(await metricsModule.briefFigures(b.scope, all, DEFAULT_RULES.invoices.fx)).toMatchObject({
        shipmentsMoved: 0,
        quotesWon: 0,
        checked: 0,
      });
    },
    invoiceStats: async () => {
      const all = { start: new Date(0), end: new Date(Date.now() + 60_000) };
      expect(await metricsModule.invoiceStats(b.scope, all)).toMatchObject({
        checked: 0,
        posted: 0,
        flagged: 0,
      });
    },
    crewNeedingAttention: async () => {
      await unwrap(db).insert(jobEvents).values({
        tenantId: a.id,
        jobName: 'test.crew_job',
        jobId: 'iso-1',
        status: 'failed',
        traceId: newTraceId(),
      });
      const crewOf = (name: string) =>
        name === 'test.crew_job' ? ('operations_coordinator' as const) : null;
      expect(await metricsModule.crewNeedingAttention(b.scope, new Date(), crewOf)).toEqual([]);
      expect(await metricsModule.crewNeedingAttention(a.scope, new Date(), crewOf)).toEqual([
        'operations_coordinator',
      ]);
    },
    latestCrewActivity: async () => {
      expect(await metricsModule.latestCrewActivity(b.scope)).toEqual([]);
      expect((await metricsModule.latestCrewActivity(a.scope)).map((e) => e.summary)).toEqual([
        'Operations Coordinator linked an email',
      ]);
    },
  },
  auditRepo: {
    listAudit: async () => {
      const rows = await repos.auditRepo.listAudit(b.scope, { limit: 500 });
      expect(rows.every((r) => r.tenantId === b.id)).toBe(true);
    },
    auditActions: async () => {
      await unwrap(db).insert(auditLog).values({
        tenantId: a.id,
        actorType: 'system',
        action: 'tenancy.audit_action',
        summary: 'A only',
        traceId: newTraceId(),
      });
      expect(await repos.auditRepo.auditActions(b.scope)).not.toContain('tenancy.audit_action');
      expect(await repos.auditRepo.auditActions(a.scope)).toContain('tenancy.audit_action');
    },
  },
  trackingRepo: {
    recordMilestones: async () => {
      // B's scope with A's shipment: the composite key refuses it.
      await expect(
        repos.trackingRepo.recordMilestones(b.scope, {
          shipmentId: aShipmentId,
          milestones: [trackingMilestone('2026-10-21T14:00:00Z')],
          receivedAt: new Date(),
        }),
      ).rejects.toThrow();
    },
    milestonesOf: async () => {
      await trackingOfA();
      expect((await repos.trackingRepo.milestonesOf(a.scope, aShipmentId)).length).toBeGreaterThan(0);
      expect(await repos.trackingRepo.milestonesOf(b.scope, aShipmentId)).toEqual([]);
    },
    milestonesFor: async () => {
      await trackingOfA();
      expect((await repos.trackingRepo.milestonesFor(b.scope, [aShipmentId])).size).toBe(0);
    },
    applyMilestones: async () => {
      const before = await repos.shipmentsRepo.getShipment(a.scope, aShipmentId);
      await repos.trackingRepo.applyMilestones(b.scope, {
        shipmentId: aShipmentId,
        update: { eta: new Date('2030-01-01T00:00:00Z') },
        timeline: null,
        actorRoleKey: 'operations_coordinator',
      });
      expect((await repos.shipmentsRepo.getShipment(a.scope, aShipmentId))?.eta).toEqual(before?.eta);
    },
    arrivalNoticeFactsFor: async () => {
      expect((await repos.trackingRepo.arrivalNoticeFactsFor(b.scope, [aShipmentId])).size).toBe(0);
    },
    arrivalNoticeFacts: async () => {
      expect(await repos.trackingRepo.arrivalNoticeFacts(b.scope, aShipmentId)).toBeNull();
    },
    freeTimeCandidates: async () => {
      await trackingOfA();
      // A's shipment is by air (no container clocks); B never sees A's shipments either way.
      expect(await repos.trackingRepo.freeTimeCandidates(b.scope)).not.toContain(aShipmentId);
      expect(await repos.trackingRepo.freeTimeCandidates(a.scope)).not.toContain(aShipmentId);
    },
    alertsSent: async () => {
      await repos.trackingRepo.claimAlert(a.scope, {
        shipmentId: aShipmentId,
        containerNumber: 'TENA0000001',
        clock: 'demurrage',
        threshold: 3,
      });
      expect((await repos.trackingRepo.alertsSent(b.scope, aShipmentId)).size).toBe(0);
    },
    claimAlert: async () => {
      await expect(
        repos.trackingRepo.claimAlert(b.scope, {
          shipmentId: aShipmentId,
          containerNumber: 'TENA0000002',
          clock: 'demurrage',
          threshold: 1,
        }),
      ).rejects.toThrow();
    },
    setAlertApproval: async () => {
      const id = await repos.trackingRepo.claimAlert(a.scope, {
        shipmentId: aShipmentId,
        containerNumber: 'TENA0000003',
        clock: 'detention',
        threshold: 0,
      });
      await repos.trackingRepo.setAlertApproval(b.scope, id!, liveApprovalId);
      const [row] = await unwrap(db).select().from(freeTimeAlerts).where(eq(freeTimeAlerts.id, id!));
      expect(row?.approvalId).toBeNull();
    },
    mapShipments: async () => {
      expect(await repos.trackingRepo.mapShipments(b.scope, [aShipmentId])).toEqual([]);
      expect((await repos.trackingRepo.mapShipments(a.scope, [aShipmentId])).length).toBe(1);
    },
    flagForDelay: async () => {
      const before = await repos.shipmentsRepo.getShipment(a.scope, aShipmentId);
      await repos.trackingRepo.flagForDelay(b.scope, aShipmentId, new Date());
      expect((await repos.shipmentsRepo.getShipment(a.scope, aShipmentId))?.statusFlag).toBe(
        before?.statusFlag,
      );
    },
    alertsBetween: async () => {
      await repos.trackingRepo.claimAlert(a.scope, {
        shipmentId: aShipmentId,
        containerNumber: 'TENA0000004',
        clock: 'demurrage',
        threshold: 3,
      });
      const period = { start: new Date(Date.now() - 3_600_000), end: new Date(Date.now() + 60_000) };
      expect(await repos.trackingRepo.alertsBetween(b.scope, period)).toEqual([]);
      expect((await repos.trackingRepo.alertsBetween(a.scope, period)).length).toBeGreaterThan(0);
    },
  },
  incomingRepo: {
    incomingSince: async () => {
      const { connectionId } = await aForwarding();
      const stored = await repos.inboxRepo.storeInbound(a.scope, {
        connectionId,
        mailboxId: null,
        channel: 'email',
        externalId: `in-${newTraceId()}`,
        internetMessageId: null,
        threadExternalId: null,
        fromAddress: 'guest@a.test',
        fromName: 'Guest A',
        to: [],
        cc: [],
        subject: 'A only',
        bodyText: 'x',
        bodyHtmlSanitized: null,
        receivedAt: new Date(),
        headers: {},
        rawStorageKey: null,
        ingestNotes: [],
        forwardedByAddress: null,
        forwardedByName: null,
      });
      const since = new Date(Date.now() - 60_000);
      const mine = await repos.incomingRepo.incomingSince(a.scope, { since, limit: 50, now: new Date() });
      expect(mine.some((c) => c.id === stored.id)).toBe(true);
      const theirs = await repos.incomingRepo.incomingSince(b.scope, { since, limit: 50, now: new Date() });
      expect(theirs.some((c) => c.id === stored.id)).toBe(false);
    },
  },
  liveRepo: {
    startTask: async () => {
      const id = await repos.liveRepo.startTask(b.scope, {
        roleKey: 'pricing_officer',
        kind: 'quote.draft',
        title: 'B task',
        planned: 5,
      });
      const [row] = await unwrap(db).select().from(crewTasks).where(eq(crewTasks.id, id));
      expect(row?.tenantId).toBe(b.id);
      expect(
        (await repos.liveRepo.latestTasks(a.scope, ['pricing_officer'])).get('pricing_officer')?.title,
      ).not.toBe('B task');
      // Not left running: anyWorking's case expects B idle.
      await repos.liveRepo.finishTask(b.scope, id, { status: 'failed', summary: 'done' });
    },
    addStep: async () => {
      const id = await liveTaskOfA();
      await expect(
        repos.liveRepo.addStep(b.scope, id, { seq: 9, label: 'B step', stage: 'work' }),
      ).rejects.toThrow();
      const trace = await repos.liveRepo.traceFor(a.scope, { approvalId: liveApprovalId });
      expect(trace?.steps.map((s) => s.label)).not.toContain('B step');
    },
    finishTask: async () => {
      const id = await liveTaskOfA();
      await expect(
        repos.liveRepo.finishTask(b.scope, id, { status: 'failed', summary: 'B' }),
      ).rejects.toThrow();
      const [row] = await unwrap(db).select().from(crewTasks).where(eq(crewTasks.id, id));
      expect(row?.status).toBe('waiting_approval');
    },
    emitCounter: async () => {
      const before = await repos.liveRepo.lastEventId(a.scope);
      await repos.liveRepo.emitCounter(b.scope, { roleKey: null, deltas: { tasks: 1 } });
      expect(await repos.liveRepo.lastEventId(a.scope)).toBe(before);
    },
    emitInbound: async () => {
      const before = await repos.liveRepo.lastEventId(a.scope);
      await repos.liveRepo.emitInbound(b.scope, {
        messageId: newTraceId(),
        channel: 'email',
        from: 'B',
        subject: 'B',
        attachments: 0,
      });
      expect(await repos.liveRepo.lastEventId(a.scope)).toBe(before);
    },
    emitCatch: async () => {
      const before = await repos.liveRepo.lastEventId(a.scope);
      await repos.liveRepo.emitCatch(b.scope, {
        roleKey: 'accounts_payable_officer',
        kind: 'overcharge',
        amountMinor: 100,
        currency: 'AED',
        caption: 'B',
        href: '/app/invoices/b',
      });
      expect(await repos.liveRepo.lastEventId(a.scope)).toBe(before);
      expect((await repos.liveRepo.eventsSince(a.scope, before)).length).toBe(0);
    },
    eventsSince: async () => {
      await liveTaskOfA();
      expect((await repos.liveRepo.eventsSince(a.scope, 0)).length).toBeGreaterThan(0);
      const ofB = await repos.liveRepo.eventsSince(b.scope, 0);
      const aIds = new Set((await repos.liveRepo.eventsSince(a.scope, 0, 1000)).map((e) => e.id));
      expect(ofB.some((e) => aIds.has(e.id))).toBe(false);
    },
    eventById: async () => {
      await liveTaskOfA();
      const last = await repos.liveRepo.lastEventId(a.scope);
      expect(await repos.liveRepo.eventById(a.scope, last)).not.toBeNull();
      expect(await repos.liveRepo.eventById(b.scope, last)).toBeNull();
    },
    lastEventId: async () => {
      await liveTaskOfA();
      expect(await repos.liveRepo.lastEventId(b.scope)).not.toBe(await repos.liveRepo.lastEventId(a.scope));
    },
    anyWorking: async () => {
      await repos.liveRepo.startTask(a.scope, {
        roleKey: 'tender_analyst',
        kind: 'tender.price',
        title: 'A running',
        planned: 4,
      });
      expect(await repos.liveRepo.anyWorking(a.scope, new Date())).toBe(true);
      expect(await repos.liveRepo.anyWorking(b.scope, new Date())).toBe(false);
    },
    latestTasks: async () => {
      await liveTaskOfA();
      expect((await repos.liveRepo.latestTasks(a.scope, ['shipment_controller'])).size).toBe(1);
      expect((await repos.liveRepo.latestTasks(b.scope, ['shipment_controller'])).size).toBe(0);
    },
    traceFor: async () => {
      await liveTaskOfA();
      expect(await repos.liveRepo.traceFor(a.scope, { approvalId: liveApprovalId })).not.toBeNull();
      expect(await repos.liveRepo.traceFor(b.scope, { approvalId: liveApprovalId })).toBeNull();
      expect(
        await repos.liveRepo.traceFor(b.scope, { subjectType: 'shipment', subjectId: 'tenancy-live-a' }),
      ).toBeNull();
    },
    approvalsWithTrace: async () => {
      await liveTaskOfA();
      expect((await repos.liveRepo.approvalsWithTrace(a.scope, [liveApprovalId])).size).toBe(1);
      expect((await repos.liveRepo.approvalsWithTrace(b.scope, [liveApprovalId])).size).toBe(0);
    },
    finishedSince: async () => {
      const id = await liveTaskOfA();
      const since = new Date(Date.now() - 3_600_000);
      expect((await repos.liveRepo.finishedSince(a.scope, since, 500)).map((t) => t.taskId)).toContain(id);
      expect((await repos.liveRepo.finishedSince(b.scope, since, 500)).map((t) => t.taskId)).not.toContain(
        id,
      );
    },
    lastFinishedAt: async () => {
      await liveTaskOfA();
      const ofA = await repos.liveRepo.lastFinishedAt(a.scope);
      expect(ofA).not.toBeNull();
      expect(await repos.liveRepo.lastFinishedAt(b.scope)).not.toEqual(ofA);
    },
    finishTimes: async () => {
      await liveTaskOfA();
      const since = new Date(Date.now() - 3_600_000);
      const ofA = await repos.liveRepo.finishTimes(a.scope, since);
      const ofB = await repos.liveRepo.finishTimes(b.scope, since);
      expect(ofA.length).toBeGreaterThan(ofB.length);
    },
  },
};

// Tenant-scoped functions exported outside the repository namespaces.
const TOP_LEVEL: Record<string, Case> = {
  writeAudit: async () => {
    const id = await audit.writeAudit(b.scope, { action: 'test.isolation', summary: 'B' });
    const [row] = await unwrap(db).select().from(auditLog).where(eq(auditLog.id, id));
    expect(row?.tenantId).toBe(b.id);
  },
  withAudit: async () => {
    const id = await audit.withAudit(b.scope, { action: 'test.isolation', summary: 'B' }, async () => 'x');
    expect(id).toBe('x');
    const rows = await repos.auditRepo.listAudit(a.scope, { action: 'test.isolation' });
    expect(rows).toEqual([]);
  },
  nextSequenceValue: async () => {
    const first = await seq.nextSequenceValue(a.scope, 'isolation', 100);
    expect(await seq.nextSequenceValue(b.scope, 'isolation', 100)).toBe(first);
    expect(await seq.nextSequenceValue(a.scope, 'isolation', 100)).toBe(first + 1);
  },
  bumpSequenceTo: async () => {
    await seq.bumpSequenceTo(b.scope, 'bump', 5000);
    const rows = await unwrap(db)
      .select()
      .from(sequences)
      .where(and(eq(sequences.tenantId, a.id), eq(sequences.name, 'bump')));
    expect(rows).toEqual([]);
  },
  inTransaction: async () => {
    const seen = await inTransaction(b.scope, async (tx) => tx.tenantId);
    expect(seen).toBe(b.id);
  },
  readOnlyTransaction: async () => {
    const seen = await readOnlyTransaction(b.scope, async (tx) => tx.tenantId);
    expect(seen).toBe(b.id);
  },
  createNotification: async () =>
    expect(createNotification(b.scope, { userId: aStaffId, kind: 'system', title: 'x' })).rejects.toThrow(
      /not a user of this tenant/,
    ),
};

/** Root exports that take no tenant scope (handles, auth, passwords, system jobs). */

/** An Outlook connection of tenant A with one subscribed mailbox. */
/** A forwarding alias of tenant A (B102). */
async function aForwarding() {
  const alias = `a-${newTraceId().toLowerCase()}@usemarsa.test`;
  const [conn] = await unwrap(db)
    .insert(connections)
    .values({
      tenantId: a.id,
      kind: 'forwarding',
      status: 'connected',
      displayName: 'Email forwarding',
      config: { address: alias, allowedSenderDomains: ['a.test'], allowedSenderAddresses: [] },
    })
    .returning({ id: connections.id });
  return { connectionId: conn!.id, alias };
}

async function aMailbox() {
  const [conn] = await unwrap(db)
    .insert(connections)
    .values({
      tenantId: a.id,
      kind: 'outlook',
      status: 'connected',
      displayName: 'A Outlook',
      config: { directoryId: `dir-a-${newTraceId()}`, verifiedDomains: ['a.test'] },
    })
    .returning({ id: connections.id });
  const [box] = await unwrap(db)
    .insert(mailboxes)
    .values({
      tenantId: a.id,
      connectionId: conn!.id,
      address: `ops-${newTraceId()}@a.test`,
      subscriptionId: `sub-${newTraceId()}`,
    })
    .returning({ id: mailboxes.id, subscriptionId: mailboxes.subscriptionId });
  return { connectionId: conn!.id, mailboxId: box!.id, subscriptionId: box!.subscriptionId! };
}

/** An inbound message of tenant A, linked to A's shipment, in thread `conv-a`. */
/** A document of tenant A on its file, at a fresh page range. */
async function aDocument(): Promise<string> {
  const page = Math.floor(Math.random() * 1_000_000) + 1;
  const [row] = await unwrap(db)
    .insert(documents)
    .values({ tenantId: a.id, fileId: aFileId, docType: 'other', pageStart: page, pageEnd: page })
    .returning({ id: documents.id });
  return row!.id;
}

const invoiceRecord = (): repos.supplierInvoicesRepo.InvoiceRecord => ({
  fileId: null,
  documentId: null,
  supplierId: aOrgId,
  shipmentId: null,
  quoteId: null,
  invoiceNumber: `A-${newTraceId().slice(-6)}`,
  invoiceNumberNormalized: 'A',
  invoiceDate: '2026-10-20',
  dueDate: null,
  currency: 'AED',
  subtotalMinor: 100,
  vatMinor: 5,
  totalMinor: 105,
  lines: [],
  supplierTrn: null,
  documentKind: 'invoice',
  extracted: null,
  aiCallId: null,
  receivedAt: new Date(),
});

/** A supplier invoice of tenant A, on a file of its own. */
async function aInvoice(status: 'checking' | 'ready_to_post' = 'checking') {
  const [f] = await unwrap(db)
    .insert(files)
    .values({
      tenantId: a.id,
      storageKey: `test/${a.id}/${newTraceId()}.pdf`,
      filename: 'inv.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 1,
      sha256: newTraceId(),
      source: 'upload',
    })
    .returning({ id: files.id });
  const { id } = await repos.supplierInvoicesRepo.createFromFile(a.scope, {
    ...invoiceRecord(),
    fileId: f!.id,
  });
  if (status !== 'checking') await repos.supplierInvoicesRepo.setStatus(a.scope, [id], status, new Date());
  return { id, fileId: f!.id };
}

async function aInbound(status: 'needs_review' | 'processed' = 'processed') {
  const [conn] = await unwrap(db)
    .insert(connections)
    .values({ tenantId: a.id, kind: 'demo_email', status: 'connected', displayName: 'A inbox' })
    .returning({ id: connections.id });
  const internetMessageId = `<${newTraceId()}@a.test>`;
  const [m] = await unwrap(db)
    .insert(messages)
    .values({
      tenantId: a.id,
      connectionId: conn!.id,
      channel: 'email',
      direction: 'inbound',
      externalId: newTraceId(),
      internetMessageId,
      threadExternalId: 'conv-a',
      shipmentId: aShipmentId,
      status,
      fromAddress: 'a-contact@a.test',
    })
    .returning({ id: messages.id });
  return { connectionId: conn!.id, messageId: m!.id, internetMessageId };
}

/** Rate memory of tenant A (M14): an import, a past quote request, the quote sent back and its price. */
function memoryObservation(messageId: string, dedupeKey: string) {
  return {
    kind: 'bought' as const,
    mode: 'sea_fcl' as const,
    originCode: 'CNSHA',
    originText: 'Shanghai',
    destinationCode: 'AEJEA',
    destinationText: 'Jebel Ali',
    viaCode: null,
    unit: 'per_40hc' as const,
    priceMinor: 284_000,
    currency: 'USD',
    surcharges: [],
    minChargeMinor: null,
    transitDays: null,
    validFrom: null,
    validTo: null,
    equipment: '40HC',
    organizationId: null,
    carrierId: null,
    observedAt: new Date(),
    sourceMessageId: messageId,
    sourceFileId: null,
    sourceKind: 'partner_reply' as const,
    evidence: { fields: {} },
    confidence: 0.9,
    dedupeKey,
  };
}

async function aMemory() {
  const connectionId = await repos.rateMemoryRepo.importConnection(a.scope);
  const imp = await repos.rateMemoryRepo.createImport(a.scope, {
    source: 'upload',
    connectionId,
    days: 30,
    now: new Date(),
  });
  const threadId = `<${newTraceId()}@a.test>`;
  const [m] = await unwrap(db)
    .insert(messages)
    .values({
      tenantId: a.id,
      connectionId,
      channel: 'email',
      direction: 'inbound',
      externalId: `A-up-${crypto.randomUUID()}`,
      threadId,
      subject: 'A secret request',
      receivedAt: new Date(),
      status: 'processed',
      classification: 'quote_request',
      source: 'upload',
      importId: imp.id,
    })
    .returning({ id: messages.id });
  const [sent] = await unwrap(db)
    .insert(messages)
    .values({
      tenantId: a.id,
      connectionId,
      channel: 'email',
      direction: 'outbound',
      externalId: `A-up-${crypto.randomUUID()}`,
      threadId,
      subject: 'RE: A secret request',
      receivedAt: new Date(),
      status: 'processed',
      source: 'upload',
      importId: imp.id,
    })
    .returning({ id: messages.id });
  await repos.rateMemoryRepo.insertObservations(a.scope, [
    { ...memoryObservation(sent!.id, `a-${newTraceId()}`), kind: 'sold' },
  ]);
  const { rows } = await repos.rateMemoryRepo.listObservations(a.scope, { timeZone: 'Asia/Dubai', limit: 1 });
  return {
    connectionId,
    importId: imp.id,
    messageId: m!.id,
    sentId: sent!.id,
    threadId,
    observationId: rows[0]!.id,
  };
}

/** An inbound WhatsApp message of tenant A from +971500000111. */
async function aWhatsApp(): Promise<string> {
  const [conn] = await unwrap(db)
    .insert(connections)
    .values({ tenantId: a.id, kind: 'whatsapp_simulator', status: 'connected', displayName: 'A wa' })
    .returning({ id: connections.id });
  const [m] = await unwrap(db)
    .insert(messages)
    .values({
      tenantId: a.id,
      connectionId: conn!.id,
      channel: 'whatsapp',
      direction: 'inbound',
      externalId: `A-wa-${crypto.randomUUID()}`,
      fromAddress: '+971500000111',
      bodyText: 'Hello',
      receivedAt: new Date(),
    })
    .returning({ id: messages.id });
  return m!.id;
}

const NOT_TENANT_SCOPED = [
  'payablesSystemRepo',
  'crewSystemRepo',
  'approvalExpiryRepo',
  'asOperator',
  'asSystem',
  'authRepo',
  'connect',
  'databaseReadiness',
  // The operator's demo controls: demo tenants only, through an operator handle.
  'demoAdminRepo',
  // A hash of a text: the recording key of its embedding (no data).
  'embedFixtureKey',
  'EXPECTED_MIGRATION',
  'evalsRepo',
  'forTenant',
  'hashPassword',
  'hashToken',
  'heartbeatsTableExists',
  'latestHeartbeat',
  'newToken',
  'opsAlertsRepo',
  'opsConsoleRepo',
  'opsRepo',
  'PASSWORD_MIN_LENGTH',
  'passwordProblems',
  'pruneHeartbeats',
  'recordErrorEvent',
  'recordHeartbeat',
  'recordJobEvent',
  'recordRequest',
  // The nightly retention job: every tenant, each on its own setting.
  'retentionRepo',
  // The WhatsApp webhook finds the tenant from the business number.
  'whatsappSystemRepo',
  // The operator console sets tenants up.
  'tenantAdminRepo',
  'systemContext',
  'verifyPassword',
  'writeSystemAudit',
];

const TENANT_SCOPED = [
  'supplierContactsRepo',
  'incomingRepo',
  'advisoriesRepo',
  'rateMemoryRepo',
  'trackingRepo',
  'liveRepo',
  'forwardingRepo',
  'reportsRepo',
  'briefsRepo',
  'chasesRepo',
  'pricingRepo',
  'pipelineRepo',
  'salesRepo',
  'conciergeRepo',
  'customersRepo',
  'costControlRepo',
  'creditRepo',
  'tendersRepo',
  'knowledgeRepo',
  'crewStatsRepo',
  'exportsRepo',
  'searchRepo',
  'addinRepo',
  'rateRequestsRepo',
  'supplierInvoicesRepo',
  'documentsRepo',
  'approvalContextRepo',
  'inboxRepo',
  'mailSyncRepo',
  'aiCallsRepo',
  'memoryRepo',
  'messagesRepo',
  'filesRepo',
  'shipmentViewsRepo',
  'approvalsRepo',
  'metrics',
  'tenantsRepo',
  'usersRepo',
  'organizationsRepo',
  'quotesRepo',
  'shipmentsRepo',
  'notificationsRepo',
  'auditRepo',
] as const;

function checkinInput(organizationId: string) {
  return {
    organizationId,
    perMonth: 6,
    usually: '6 containers / month',
    usualLane: null,
    lastShipmentAt: new Date(Date.now() - 58 * 86_400_000),
    daysSinceLast: 58,
    lostVolume: 'high' as const,
    draft: { subject: 'Checking in', body: 'Hello', language: 'en' as const, to: null },
    now: new Date(),
  };
}

/** A delivered shipment of A's, for the Cost Controller's cases. */
/** A correction of A's (an example with before and after). */
async function aCorrection() {
  const [row] = await unwrap(db)
    .insert(memoryItems)
    .values({
      tenantId: a.id,
      crewRoleKey: 'sales_coordinator',
      promptKey: 'followup.draft',
      kind: 'example',
      title: 'A edit',
      before: { body: 'a' },
      after: { body: 'b' },
    })
    .returning({ id: memoryItems.id });
  return row!.id;
}

/** A rule A's crew proposed, waiting for a person. */
async function aProposal() {
  const [row] = await unwrap(db)
    .insert(memoryItems)
    .values({
      tenantId: a.id,
      crewRoleKey: 'sales_coordinator',
      promptKey: 'followup.draft',
      kind: 'rule',
      title: 'A proposal',
      instruction: 'A proposal',
      active: false,
    })
    .returning({ id: memoryItems.id });
  return row!.id;
}

/** A confirmed Pricing Officer rule of A's that code applies (cheapest first, for everyone). */
async function aConfirmedRule() {
  const [row] = await unwrap(db)
    .insert(memoryItems)
    .values({
      tenantId: a.id,
      crewRoleKey: 'pricing_officer',
      promptKey: 'quote.draft_reply',
      kind: 'rule',
      title: 'A rule',
      instruction: 'Put the cheapest option first',
      action: { optionOrder: 'cheapest_first' },
      active: true,
      confirmedAt: new Date(),
    })
    .returning({ id: memoryItems.id });
  return row!.id;
}

/** A unit vector along one axis (768 dimensions, as the schema stores them). */
function unitVector(axis: number): number[] {
  return Array.from({ length: 768 }, (_, i) => (i === axis ? 1 : 0));
}

/** A ready knowledge source of A's with one embedded chunk. */
async function aSource() {
  const [source] = await unwrap(db)
    .insert(knowledgeSources)
    .values({ tenantId: a.id, title: 'A SOP', kind: 'sop', textContent: 'a', status: 'ready', chunkCount: 1 })
    .returning({ id: knowledgeSources.id });
  const [chunk] = await unwrap(db)
    .insert(knowledgeChunks)
    .values({ tenantId: a.id, sourceId: source!.id, ordinal: 0, content: 'A only', embedding: unitVector(0) })
    .returning({ id: knowledgeChunks.id });
  return { sourceId: source!.id, chunkId: chunk!.id };
}

/** A question of A's owner that found no answer. */
async function aQuestion() {
  const [row] = await unwrap(db)
    .insert(knowledgeQuestions)
    .values({
      tenantId: a.id,
      userId: a.owner.id,
      question: 'A question',
      answer: 'A answer',
      grounded: false,
    })
    .returning({ id: knowledgeQuestions.id });
  return { questionId: row!.id };
}

/** A tender of A's (on A's file), optionally with one gap lane. */
async function aTender(status?: 'mapping_review', withLane = false) {
  const [row] = await unwrap(db)
    .insert(tenders)
    .values({ tenantId: a.id, name: 'A tender', fileId: aFileId, ...(status ? { status } : {}) })
    .returning({ id: tenders.id });
  if (withLane)
    await unwrap(db)
      .insert(tenderLanes)
      .values({ ...tenderLane(), tenantId: a.id, tenderId: row!.id });
  return { tenderId: row!.id };
}

function tenderLane() {
  return {
    sheet: 'Sea',
    rowIndex: 5,
    originText: 'Shanghai',
    destinationText: 'Jebel Ali',
    originCode: 'CNSHA',
    destinationCode: 'AEJEA',
    mode: 'sea_fcl' as const,
    equipment: '40HC',
    volume: null,
    volumeUnit: null,
    sellPriceMinor: null,
    costPriceMinor: null,
    currency: null,
    source: 'gap' as const,
    rateId: null,
    gapReason: 'no_rate',
    notes: null,
    prices: [],
    carrier: null,
    transitDays: null,
    rateValidTo: null,
    duplicateOfRow: null,
  };
}

/** A file of B's (a tender B uploads). */
async function bFile() {
  return repos.filesRepo.createUpload(b.scope, {
    storageKey: `test/${b.id}/${newTraceId()}.xlsx`,
    filename: 'b.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    sizeBytes: 1,
    sha256: newTraceId(),
  });
}

/** One of A's customers with an overdue invoice, and optionally a reminder (waiting or sent). */
async function anOverdueInvoice(reminder: 'pending' | 'executed' | null = null) {
  const number = `TC-INV-${crypto.randomUUID().slice(0, 8)}`;
  const [org] = await unwrap(db)
    .insert(organizations)
    .values({
      tenantId: a.id,
      name: `A owes ${number}`,
      nameNormalized: `a owes ${number}`,
      kind: 'customer',
    })
    .returning({ id: organizations.id });
  const [invoice] = await unwrap(db)
    .insert(customerInvoices)
    .values({
      tenantId: a.id,
      number,
      customerId: org!.id,
      issueDate: '2026-01-01',
      dueDate: '2026-02-01',
      currency: 'AED',
      totalMinor: 10_000,
      balanceMinor: 10_000,
      status: 'overdue',
    })
    .returning({ id: customerInvoices.id });
  if (reminder)
    await unwrap(db)
      .insert(approvals)
      .values({
        tenantId: a.id,
        crewRoleKey: 'credit_controller',
        kind: 'send_payment_reminder',
        title: 'A reminder',
        status: reminder,
        payload: { customerId: org!.id, invoiceIds: [invoice!.id], cadenceStep: 1 },
        originalPayload: {},
        organizationId: org!.id,
        requiredRole: 'staff',
        idempotencyKey: `tc:${newTraceId()}`,
        traceId: newTraceId(),
      });
  return { customerId: org!.id, invoiceId: invoice!.id, number };
}

async function aDeliveredShipment() {
  const [row] = await unwrap(db)
    .insert(shipments)
    .values({
      tenantId: a.id,
      ref: `TC-${crypto.randomUUID().slice(0, 6)}`,
      mode: 'road',
      direction: 'import',
      stage: 'delivered',
      ata: new Date(),
    })
    .returning({ id: shipments.id });
  return row!.id;
}

/** A contact of one of A's customers with a WhatsApp number of its own. */
async function aWhatsAppContact() {
  const phone = `+9715${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const [org] = await unwrap(db)
    .insert(organizations)
    .values({ tenantId: a.id, name: `A chat ${phone}`, nameNormalized: `a chat ${phone}`, kind: 'customer' })
    .returning({ id: organizations.id });
  const [contact] = await unwrap(db)
    .insert(contacts)
    .values({ tenantId: a.id, organizationId: org!.id, name: 'A chatter', whatsappPhone: phone })
    .returning({ id: contacts.id });
  return { phone, orgId: org!.id, contactId: contact!.id };
}

async function aWhatsAppMessage(phone: string) {
  const [conn] = await unwrap(db)
    .insert(connections)
    .values({ tenantId: a.id, kind: 'whatsapp_simulator', status: 'connected', displayName: 'A WhatsApp' })
    .returning({ id: connections.id });
  const [m] = await unwrap(db)
    .insert(messages)
    .values({
      tenantId: a.id,
      connectionId: conn!.id,
      channel: 'whatsapp',
      direction: 'inbound',
      externalId: `wa-${crypto.randomUUID()}`,
      fromAddress: phone,
      bodyText: 'Where is my container?',
      receivedAt: new Date(),
    })
    .returning({ id: messages.id });
  return m!.id;
}

/** A carrier-email discharge of tenant A's shipment (the clocks can run). */
function trackingMilestone(at: string) {
  return {
    kind: 'discharged' as const,
    classifier: 'actual' as const,
    at: new Date(at),
    dateOnly: false,
    source: 'carrier_email' as const,
    locationCode: 'AEJEA',
    locationName: 'Jebel Ali',
    containerNumber: 'TENA0000001',
    vessel: null,
    voyage: null,
    flight: null,
    evidence: { quote: 'Discharged at Jebel Ali' },
  };
}
async function trackingOfA() {
  await repos.trackingRepo.recordMilestones(a.scope, {
    shipmentId: aShipmentId,
    milestones: [trackingMilestone('2026-10-24T03:00:00Z')],
    receivedAt: new Date(),
  });
}

const liveApprovalId = '00000000-0000-4000-8000-00000000a11e';
/** A finished Shipment Controller task of tenant A, waiting on an approval, with one step. */
async function liveTaskOfA(): Promise<string> {
  const id = await repos.liveRepo.startTask(a.scope, {
    roleKey: 'shipment_controller',
    kind: 'requirements.scan',
    title: 'A task',
    planned: 3,
    subjectType: 'shipment',
    subjectId: 'tenancy-live-a',
  });
  await repos.liveRepo.addStep(a.scope, id, { seq: 1, label: 'A step', stage: 'read' });
  await repos.liveRepo.finishTask(a.scope, id, {
    status: 'waiting_approval',
    summary: 'A waits',
    approvalId: liveApprovalId,
  });
  return id;
}

describe('tenant isolation', () => {
  it('covers every exported tenant-scoped repository function', () => {
    for (const name of TENANT_SCOPED) {
      expect(Object.keys(CASES[name] ?? {}).sort(), name).toEqual(
        Object.keys((root as unknown as Record<string, object>)[name]!).sort(),
      );
    }
  });

  it('classifies every root export of @marsa/db as covered or not tenant-scoped', () => {
    const covered = new Set([...TENANT_SCOPED, ...Object.keys(TOP_LEVEL), ...NOT_TENANT_SCOPED]);
    expect(Object.keys(root).filter((name) => !covered.has(name))).toEqual([]);
  });

  for (const [fn, run] of Object.entries(TOP_LEVEL)) it(`${fn} never crosses tenants`, run);

  for (const [repoName, cases] of Object.entries(CASES)) {
    for (const [fn, run] of Object.entries(cases)) {
      it(`${repoName}.${fn} never crosses tenants`, run);
    }
  }

  it('rows created through tenant B never carry tenant A ids', async () => {
    const leaked = await unwrap(db)
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.tenantId, b.id));
    expect(leaked.map((r) => r.id)).not.toContain(aOrgId);
    const shipmentsOfB = await unwrap(db)
      .select({ tenantId: shipments.tenantId })
      .from(shipments)
      .where(eq(shipments.tenantId, b.id));
    expect(shipmentsOfB.every((s) => s.tenantId === b.id)).toBe(true);
  });

  it('every foreign key between tenant tables has its composite tenant twin (0004)', async () => {
    // Columns that may hold an operator (a user without a tenant).
    const exempt = new Set(['approvals.decided_by_operator_id']);
    const result = await unwrap(db).execute(sql`
      select c.conrelid::regclass::text as tbl, a.attname as col, c.confrelid::regclass::text as ref
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      join pg_attribute t on t.attrelid = c.conrelid and t.attname = 'tenant_id' and t.attnotnull
      where c.contype = 'f' and array_length(c.conkey, 1) = 1 and c.confrelid <> 'tenants'::regclass
        and exists (select 1 from pg_attribute r where r.attrelid = c.confrelid and r.attname = 'tenant_id')
        and not exists (
          select 1 from pg_constraint twin
          where twin.contype = 'f' and twin.conrelid = c.conrelid and twin.confrelid = c.confrelid
            and array_length(twin.conkey, 1) = 2 and c.conkey[1] = any(twin.conkey))`);
    const missing = (result.rows as Array<{ tbl: string; col: string; ref: string }>)
      .map((r) => `${r.tbl}.${r.col}`)
      .filter((name) => !exempt.has(name));
    expect(missing).toEqual([]);
  });

  it('operator access requires the operator role', async () => {
    expect(() => asOperator(db, { userId: a.owner.id, role: 'owner' })).toThrow(/operator role/);
    const operator = await createTestUser(db, null, { role: 'operator' });
    const op = asOperator(db, { userId: operator.id, role: 'operator' }, newTraceId());
    const listed = (await repos.opsRepo.listTenantsForOps(op)).map((t) => t.id);
    expect(listed).toEqual(expect.arrayContaining([a.id, b.id]));
  });
});
