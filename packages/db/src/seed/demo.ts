import { at, type Anchor } from '@marsa/core/anchor';
import { CREW_ROLE_KEYS, isRoleInPackage } from '@marsa/core/crew';
import { normalizeOrganizationName } from '@marsa/core/names';
import { newTraceId } from '@marsa/core/trace';
import {
  DEMO_MAILBOXES,
  DEMO_OPERATOR,
  DEMO_ORGANIZATIONS,
  DEMO_SHIPMENTS_V1,
  DEMO_TENANT,
  DEMO_USERS,
} from '@marsa/fixtures';
import { eq, sql } from 'drizzle-orm';
import type { Database } from '../client';
import { hashPassword } from '../passwords';
import { normalizeRef } from '../repos/shipments';
import * as s from '../schema';
import { deleteTenantData } from './reset';

// Demo seed (09-demo): seed v1 = operator, Khaleej Cargo Services, its users, crew, connections,
// organizations and the fixed-point shipments. Later milestones add the rest of the canonical data.
// Deterministic: running it twice gives the same content (ids are new, values identical).

export interface SeedOptions {
  anchor: Anchor;
  /** Password for every demo user and the operator (DEMO_PASSWORD). */
  password: string;
}

export interface SeedResult {
  tenantId: string;
  operatorId: string;
  users: Record<string, string>;
  organizations: Record<string, string>;
  shipments: Record<string, string>;
}

const GROWTH_PACKAGE = 'growth' as const;

export async function seedDemo(db: Database, options: SeedOptions): Promise<SeedResult> {
  const passwordHash = await hashPassword(options.password);
  const traceId = newTraceId();
  return db.transaction(async (tx) => {
    // Operator (not tenant-owned): created once, password kept in sync with DEMO_PASSWORD.
    const found = await tx
      .select({ id: s.users.id })
      .from(s.users)
      .where(sql`lower(${s.users.email}) = ${DEMO_OPERATOR.email.toLowerCase()}`);
    const [operator] = found[0]
      ? await tx
          .update(s.users)
          .set({ name: DEMO_OPERATOR.name, passwordHash, isActive: true })
          .where(eq(s.users.id, found[0].id))
          .returning({ id: s.users.id })
      : await tx
          .insert(s.users)
          .values({ email: DEMO_OPERATOR.email, name: DEMO_OPERATOR.name, role: 'operator', passwordHash })
          .returning({ id: s.users.id });

    // Tenant: wiped and refilled, keeping its id so links and the operator console stay valid.
    const existing = await tx
      .select({ id: s.tenants.id })
      .from(s.tenants)
      .where(eq(s.tenants.slug, DEMO_TENANT.slug));
    let tenantId: string;
    if (existing[0]) {
      tenantId = existing[0].id;
      await deleteTenantData(tx as unknown as Database, tenantId);
    } else {
      const [created] = await tx
        .insert(s.tenants)
        .values({ name: DEMO_TENANT.name, slug: DEMO_TENANT.slug, refPrefix: DEMO_TENANT.refPrefix })
        .returning({ id: s.tenants.id });
      tenantId = created!.id;
    }

    const users: Record<string, string> = {};
    for (const u of DEMO_USERS) {
      const [row] = await tx
        .insert(s.users)
        .values({
          tenantId,
          email: u.email,
          name: u.name,
          role: u.role,
          department: u.department,
          title: u.title,
          salutation: u.salutation ?? null,
          whatsappPhone: u.whatsappPhone ?? null,
          passwordHash,
        })
        .returning({ id: s.users.id });
      users[u.key] = row!.id;
    }

    await tx
      .update(s.tenants)
      .set({
        name: DEMO_TENANT.name,
        legalName: DEMO_TENANT.legalName,
        country: 'AE',
        timezone: DEMO_TENANT.timezone,
        currency: 'AED',
        refPrefix: DEMO_TENANT.refPrefix,
        package: GROWTH_PACKAGE,
        isDemo: true,
        aiConfig: { monthlyBudgetUsd: 150 },
        settings: {
          brief: { recipients: [users.khalid] },
          escalation: { operationsUserId: users.faisal, financeUserId: users.reema, salesUserId: users.sara },
          concierge: { handoverUserIds: [users.faisal] },
          operator: { qualityReviewDay: 'thu', whatsappSupportNumber: '+971500000000' },
        },
      })
      .where(eq(s.tenants.id, tenantId));

    // Crew: the Growth package's nine members hired in normal mode; the four Full members not hired.
    const now = at(options.anchor, { days: -60, at: '09:00' });
    await tx.insert(s.tenantCrew).values(
      CREW_ROLE_KEYS.map((roleKey) => {
        const hired = isRoleInPackage(roleKey, GROWTH_PACKAGE);
        return {
          tenantId,
          roleKey,
          enabled: hired,
          mode: hired ? ('normal' as const) : ('off' as const),
          enabledAt: hired ? now : null,
        };
      }),
    );

    // Connections: demo adapters shown under the names the client would see (09 §1.1).
    const [email] = await tx
      .insert(s.connections)
      .values({
        tenantId,
        kind: 'demo_email',
        status: 'connected',
        displayName: 'Microsoft 365',
        config: { adapter: 'demo' },
        lastSyncAt: at(options.anchor, { minutes: -1 }),
      })
      .returning({ id: s.connections.id });
    await tx.insert(s.connections).values([
      {
        tenantId,
        kind: 'whatsapp_simulator',
        status: 'connected',
        displayName: 'WhatsApp Business',
        config: { adapter: 'simulator', phoneNumber: DEMO_TENANT.whatsappNumber },
      },
      {
        tenantId,
        kind: 'zoho_books',
        status: 'connected',
        displayName: 'Zoho Books',
        config: { adapter: 'export', purpose: 'posting approved invoices' },
      },
      {
        tenantId,
        kind: 'tms_mock',
        status: 'disconnected',
        displayName: 'CargoWise',
        config: { adapter: 'mock', note: 'needs the eAdaptor module' },
      },
    ]);
    await tx.insert(s.mailboxes).values(
      DEMO_MAILBOXES.map((m) => ({
        tenantId,
        connectionId: email!.id,
        address: m.address,
        purpose: m.purpose,
      })),
    );

    const organizations: Record<string, string> = {};
    for (const o of DEMO_ORGANIZATIONS) {
      const emails = (o.emails ?? []).map((e) => e.toLowerCase());
      const [row] = await tx
        .insert(s.organizations)
        .values({
          tenantId,
          name: o.name,
          nameNormalized: normalizeOrganizationName(o.name),
          kind: o.kind,
          roles: [...new Set([o.kind, ...(o.roles ?? [])])],
          flags: o.flags ?? {},
          trn: o.trn ?? null,
          country: o.country,
          city: o.city ?? null,
          emails,
          emailDomains: [...new Set(emails.map((e) => e.split('@')[1]!))],
          paymentTermsDays: o.paymentTermsDays ?? null,
          preferredLanguage: o.preferredLanguage ?? 'en',
          tags: o.tags ?? [],
        })
        .returning({ id: s.organizations.id });
      organizations[o.key] = row!.id;
      for (const [index, c] of (o.contacts ?? []).entries()) {
        await tx.insert(s.contacts).values({
          tenantId,
          organizationId: row!.id,
          name: c.name,
          salutation: c.salutation ?? null,
          email: c.email ?? null,
          whatsappPhone: c.whatsappPhone ?? null,
          roleTitle: c.roleTitle ?? null,
          isPrimary: index === 0,
        });
      }
    }

    const shipments: Record<string, string> = {};
    const day = (days: number | undefined, time = '12:00') =>
      days === undefined ? null : at(options.anchor, { days, at: time });
    for (const sh of DEMO_SHIPMENTS_V1) {
      const containers = (sh.containers ?? []).map((c) => ({
        number: c.number,
        type: c.type,
        seal: c.seal ?? null,
      }));
      const [row] = await tx
        .insert(s.shipments)
        .values({
          tenantId,
          ref: sh.ref,
          mode: sh.mode,
          direction: sh.direction,
          stage: sh.stage,
          statusFlag: sh.statusFlag,
          customerId: organizations[sh.customer] ?? null,
          shipperId: sh.shipper ? (organizations[sh.shipper] ?? null) : null,
          consigneeId: sh.consignee ? (organizations[sh.consignee] ?? null) : null,
          carrierId: sh.carrier ? (organizations[sh.carrier] ?? null) : null,
          partnerAgentId: sh.partner ? (organizations[sh.partner] ?? null) : null,
          originCode: sh.origin[0],
          originName: sh.origin[1],
          destinationCode: sh.destination[0],
          destinationName: sh.destination[1],
          bookedAt: day(sh.bookedDays, '10:00'),
          etd: day(sh.etdDays, '18:00'),
          atd: day(sh.atdDays, '18:00'),
          eta: day(sh.etaDays, '06:00'),
          mblNo: sh.mblNo ?? null,
          containers,
          refsNormalized: [sh.ref, sh.mblNo, ...containers.map((c) => c.number)]
            .filter((v): v is string => Boolean(v))
            .map(normalizeRef),
          pieces: sh.pieces ?? null,
          packageType: sh.packageType ?? null,
          grossWeightKg: sh.grossWeightKg ?? null,
          commodity: sh.commodity ?? null,
          incoterm: sh.incoterm ?? null,
          isInsured: sh.isInsured ?? false,
          weBookedMainFreight: sh.weBookedMainFreight ?? true,
          currentLocation: sh.currentLocation ?? null,
          assignedUserId: users.faisal ?? null,
        })
        .returning({ id: s.shipments.id });
      shipments[sh.ref] = row!.id;
      await tx.insert(s.shipmentEvents).values({
        tenantId,
        shipmentId: row!.id,
        kind: 'created',
        title: `Shipment ${sh.ref} created`,
        actorType: 'system',
        occurredAt: day(sh.bookedDays ?? -1, '10:00')!,
      });
    }

    // Reference counters continue after the seeded history.
    await tx.insert(s.sequences).values([
      { tenantId, name: 'shipment', nextValue: 10400 },
      { tenantId, name: 'quote', nextValue: 1195 },
    ]);

    await tx.insert(s.auditLog).values({
      tenantId,
      actorType: 'operator',
      actorUserId: operator!.id,
      action: 'demo.seeded',
      summary: 'Demo data loaded',
      details: { anchor: options.anchor },
      traceId,
    });

    return { tenantId, operatorId: operator!.id, users, organizations, shipments };
  });
}
