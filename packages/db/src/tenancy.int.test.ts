import { newTraceId } from '@marsa/core/trace';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestTenant, createTestUser, testDb, type TestTenant } from '../test/factories';
import * as repos from './repos';
import { asOperator, unwrap } from './scope';
import { notifications, organizations, shipments, users } from './schema';

// Tenant isolation (04 §6, 10-testing §3.2): two tenants, and every exported tenant-scoped repository
// function is called with tenant B's scope against tenant A's data. A new repository function without a
// case here fails the "covers every function" test.

const db = testDb();
let a: TestTenant;
let b: TestTenant;
let aStaffId: string;
let aOrgId: string;
let aShipmentId: string;
let aShipmentRef: string;
let aNotificationId: string;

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
  aNotificationId = (
    await repos.notificationsRepo.createNotification(a.scope, {
      userId: aStaffId,
      kind: 'system',
      title: 'Hello A',
    })
  ).id;
});

afterAll(() => db.close());

type Case = () => Promise<void>;

const CASES: Record<string, Record<string, Case>> = {
  tenantsRepo: {
    getTenant: async () => expect((await repos.tenantsRepo.getTenant(b.scope)).id).toBe(b.id),
    getRules: async () => {
      await repos.tenantsRepo.updateSettings(a.scope, { pricing: { defaultMarkupPercent: 21 } });
      expect((await repos.tenantsRepo.getRules(b.scope)).pricing.defaultMarkupPercent).toBe(14);
    },
    updateSettings: async () => {
      await repos.tenantsRepo.updateSettings(b.scope, { pricing: { minimumMarginPercent: 12 } });
      expect((await repos.tenantsRepo.getRules(a.scope)).pricing.minimumMarginPercent).toBe(10);
    },
    mergeSettings: async () =>
      expect(repos.tenantsRepo.mergeSettings({ a: 1 }, { b: 2 })).toEqual({ a: 1, b: 2 }),
    listCrew: async () =>
      expect((await repos.tenantsRepo.listCrew(b.scope)).every((r) => r.tenantId === b.id)).toBe(true),
    listConnections: async () => expect(await repos.tenantsRepo.listConnections(b.scope)).toEqual([]),
  },
  usersRepo: {
    listUsers: async () => {
      const ids = (await repos.usersRepo.listUsers(b.scope)).map((u) => u.id);
      expect(ids).not.toContain(aStaffId);
      expect(ids).not.toContain(a.owner.id);
    },
    getUser: async () => expect(await repos.usersRepo.getUser(b.scope, aStaffId)).toBeNull(),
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
    getOrganization: async () =>
      expect(await repos.organizationsRepo.getOrganization(b.scope, aOrgId)).toBeNull(),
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
    },
    getShipment: async () => expect(await repos.shipmentsRepo.getShipment(b.scope, aShipmentId)).toBeNull(),
    getShipmentByRef: async () => {
      const found = await repos.shipmentsRepo.getShipmentByRef(b.scope, aShipmentRef);
      expect(found?.id).not.toBe(aShipmentId);
      expect(found === null || found.tenantId === b.id).toBe(true);
    },
    listShipments: async () =>
      expect((await repos.shipmentsRepo.listShipments(b.scope)).map((s) => s.id)).not.toContain(aShipmentId),
    listShipmentEvents: async () =>
      expect(await repos.shipmentsRepo.listShipmentEvents(b.scope, aShipmentId)).toEqual([]),
    normalizeRef: async () => expect(repos.shipmentsRepo.normalizeRef('msku 482193-0')).toBe('MSKU4821930'),
    SHIPMENT_SEQUENCE_START: async () => expect(repos.shipmentsRepo.SHIPMENT_SEQUENCE_START).toBe(10001),
  },
  notificationsRepo: {
    createNotification: async () =>
      expect(
        repos.notificationsRepo.createNotification(b.scope, { userId: aStaffId, kind: 'system', title: 'x' }),
      ).rejects.toThrow(/not a user of this tenant/),
    listNotifications: async () =>
      expect(await repos.notificationsRepo.listNotifications(b.scope, aStaffId)).toEqual([]),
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
  auditRepo: {
    listAudit: async () => {
      const rows = await repos.auditRepo.listAudit(b.scope, { limit: 500 });
      expect(rows.every((r) => r.tenantId === b.id)).toBe(true);
    },
  },
};

const TENANT_SCOPED = [
  'tenantsRepo',
  'usersRepo',
  'organizationsRepo',
  'shipmentsRepo',
  'notificationsRepo',
  'auditRepo',
] as const;

describe('tenant isolation', () => {
  it('covers every exported tenant-scoped repository function', () => {
    for (const name of TENANT_SCOPED) {
      expect(Object.keys(CASES[name] ?? {}).sort(), name).toEqual(Object.keys(repos[name]).sort());
    }
  });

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

  it('operator access requires the operator role', async () => {
    expect(() => asOperator(db, { userId: a.owner.id, role: 'owner' })).toThrow(/operator role/);
    const operator = await createTestUser(db, null, { role: 'operator' });
    const op = asOperator(db, { userId: operator.id, role: 'operator' }, newTraceId());
    const listed = (await repos.opsRepo.listTenantsForOps(op)).map((t) => t.id);
    expect(listed).toEqual(expect.arrayContaining([a.id, b.id]));
  });
});
