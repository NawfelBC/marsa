import { at, type Anchor } from '@marsa/core/anchor';
import { parseRules } from '@marsa/core/rules';
import { CREW_ROLE_KEYS, isRoleInPackage } from '@marsa/core/crew';
import { newTraceId } from '@marsa/core/trace';
import {
  ALL_DEMO_ORGANIZATIONS,
  buildDemoDataset,
  DEMO_MAILBOXES,
  DEMO_OPERATOR,
  DEMO_TENANT,
  DEMO_USERS,
  DEMO_BASELINE,
  DEMO_TIME_SAVED,
} from '@marsa/fixtures';
import { eq, sql } from 'drizzle-orm';
import type { Database } from '../client';
import { hashPassword } from '../passwords';
import * as s from '../schema';
import { insertDataset } from './dataset';
import { insertPricing } from './pricing';
import { seedReporting } from './reporting';
import { deleteTenantData } from './reset';

// Demo seed (09-demo): the operator, Khaleej Cargo Services, its users, crew and connections, and the
// generated dataset (seed v2: the fixed points of the M2 screens plus the background volume). Later
// milestones add the rest of the canonical data. Deterministic: running it twice gives the same content
// (ids are new, values identical).

export interface SeedOptions {
  anchor: Anchor;
  /** Password for every demo user and the operator (DEMO_PASSWORD). */
  password: string;
  /** Generator seed (DEMO_SEED, default 43). */
  seed?: number;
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
          timeSaved: { minutesPerTask: DEMO_TIME_SAVED },
          baseline: DEMO_BASELINE,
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
    const mailboxRows = await tx
      .insert(s.mailboxes)
      .values(
        DEMO_MAILBOXES.map((m) => ({
          tenantId,
          connectionId: email!.id,
          address: m.address,
          purpose: m.purpose,
        })),
      )
      .returning({ id: s.mailboxes.id, purpose: s.mailboxes.purpose });

    const { organizations, shipments } = await insertDataset(
      tx as unknown as Database,
      {
        tenantId,
        anchor: options.anchor,
        timeZone: DEMO_TENANT.timezone,
        users,
        mailboxes: Object.fromEntries(mailboxRows.map((m) => [m.purpose, m.id])),
        emailConnectionId: email!.id,
      },
      ALL_DEMO_ORGANIZATIONS,
      buildDemoDataset(options.seed ?? 43),
    );

    await insertPricing(tx as unknown as Database, { tenantId, anchor: options.anchor, organizations });

    // The Chief of Staff's reports and briefs, from the figures of the rows just written.
    const [tenantRow] = await tx
      .select({ settings: s.tenants.settings })
      .from(s.tenants)
      .where(eq(s.tenants.id, tenantId));
    const parsed = parseRules(tenantRow?.settings);
    if (!parsed.ok) throw new Error(`demo settings invalid: ${parsed.errors.map((e) => e.path).join(', ')}`);
    const khalid = DEMO_USERS.find((u) => u.key === 'khalid')!;
    await seedReporting(tx as unknown as Database, {
      tenantId,
      anchor: options.anchor,
      timeZone: DEMO_TENANT.timezone,
      currency: 'AED',
      rules: parsed.rules,
      owner: { id: users.khalid!, salutation: khalid.salutation ?? khalid.name },
    });

    // Reference counters continue after the seeded history.
    await tx.insert(s.sequences).values([
      { tenantId, name: 'shipment', nextValue: 10400 },
      { tenantId, name: 'quote', nextValue: 1195 },
      { tenantId, name: 'rate_request', nextValue: 1002 },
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
