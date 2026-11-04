import { anchorDate, at, type Anchor } from '@marsa/core/anchor';
import { addDays } from '@marsa/core/time';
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
} from '@marsa/fixtures';
import { eq, sql } from 'drizzle-orm';
import type { Database } from '../client';
import { hashPassword } from '../passwords';
import * as metrics from '../metrics';
import { saveSnapshot } from '../repos/reports';
import * as s from '../schema';
import { systemContext, tenantScopeOn } from '../scope';
import { insertDataset } from './dataset';

import { insertKnowledge } from './knowledge';
import { insertPricing, linkQuoteRates } from './pricing';
import { insertAdvisories } from './advisories';
import { insertRateMemory } from './rate-memory';
import { seedReporting } from './reporting';
import { deleteTenantData } from './reset';
/** What the Customer Service Officer may tell anyone (02 §3.9 FAQ; fictional demo facts). */
const DEMO_FAQ = [
  'Office hours: Monday to Friday, 08:00 to 18:00 Dubai time; closed on UAE public holidays',
  'Address: Office 1204, JAFZA One, Jebel Ali Free Zone, Dubai',
  'Documents for an import: commercial invoice, packing list, bill of lading or air waybill, and a certificate of origin when the goods need one',
  'Quotes are sent the same working day; send origin, destination, weight, dimensions and the cargo ready date',
];

// Demo seed (09-demo): the operator, Kanzara Cargo Services, its users, crew and connections, and the
// generated dataset (seed v2: the fixed points of the M2 screens plus the background volume). Later
// milestones add the rest of the canonical data. Deterministic: running it twice gives the same content
// (ids are new, values identical).

export interface SeedOptions {
  anchor: Anchor;
  /** Password for every demo user and the operator (DEMO_PASSWORD). */
  password: string;
  /** Generator seed (DEMO_SEED, default 43). */
  seed?: number;
  /** A reset from /ops/demo: the operator's existing account keeps its own password. */
  keepOperatorPassword?: boolean;
  /** DEMO_OPERATOR_EMAIL: a real address, so a deployed demo's operator can get email (B191). */
  operatorEmail?: string;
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
    // Operator (not tenant-owned): created once, password kept in sync with DEMO_PASSWORD. An account
    // still on the default address is renamed to DEMO_OPERATOR_EMAIL, so a reset never makes a second one.
    const operatorEmail = (options.operatorEmail ?? DEMO_OPERATOR.email).toLowerCase();
    const found = await tx
      .select({ id: s.users.id })
      .from(s.users)
      .where(
        sql`lower(${s.users.email}) in (${operatorEmail}, ${DEMO_OPERATOR.email.toLowerCase()}) and ${s.users.role} = 'operator'`,
      )
      .orderBy(sql`lower(${s.users.email}) = ${operatorEmail} desc`)
      .limit(1);
    const [operator] = found[0]
      ? await tx
          .update(s.users)
          // An operator someone deactivated stays deactivated: a reset never re-opens the console to them.
          .set({
            name: DEMO_OPERATOR.name,
            email: operatorEmail,
            ...(options.keepOperatorPassword ? {} : { passwordHash }),
          })
          .where(eq(s.users.id, found[0].id))
          .returning({ id: s.users.id })
      : await tx
          .insert(s.users)
          .values({ email: operatorEmail, name: DEMO_OPERATOR.name, role: 'operator', passwordHash })
          .returning({ id: s.users.id });

    // Tenant: wiped and refilled, keeping its id so links and the operator console stay valid.
    const existing = await tx
      .select({ id: s.tenants.id, aiConfig: s.tenants.aiConfig })
      .from(s.tenants)
      .where(eq(s.tenants.slug, DEMO_TENANT.slug));
    let tenantId: string;
    // A reset before a meeting must not sign the laptop and the phone out, nor switch an offline demo back
    // to live AI: users keep their ids and session versions, and the operator's offline choice is kept.
    const kept = new Map<string, { id: string; sessionVersion: number }>();
    let keepOffline = false;
    if (existing[0]) {
      tenantId = existing[0].id;
      keepOffline = (existing[0].aiConfig as { offline?: unknown } | null)?.offline === true;
      const before = await tx
        .select({ id: s.users.id, email: s.users.email, sessionVersion: s.users.sessionVersion })
        .from(s.users)
        .where(eq(s.users.tenantId, tenantId));
      for (const u of before) kept.set(u.email.toLowerCase(), { id: u.id, sessionVersion: u.sessionVersion });
      await deleteTenantData(tx as unknown as Database, tenantId);
    } else {
      const [created] = await tx
        .insert(s.tenants)
        // A demo company from its first row: a real company can never become one (B225).
        .values({
          name: DEMO_TENANT.name,
          slug: DEMO_TENANT.slug,
          refPrefix: DEMO_TENANT.refPrefix,
          isDemo: true,
        })
        .returning({ id: s.tenants.id });
      tenantId = created!.id;
    }

    const users: Record<string, string> = {};
    for (const u of DEMO_USERS) {
      const [row] = await tx
        .insert(s.users)
        .values({
          ...kept.get(u.email.toLowerCase()),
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
        aiConfig: { monthlyBudgetUsd: 150, ...(keepOffline ? { offline: true } : {}) },
        settings: {
          brief: { recipients: [users.khalid] },
          escalation: { operationsUserId: users.faisal, financeUserId: users.reema, salesUserId: users.sara },
          concierge: { handoverUserIds: [users.faisal], faq: DEMO_FAQ },
          operator: {
            qualityReviewDay: 'thu',
            whatsappSupportNumber: '+971558077451',
            name: DEMO_OPERATOR.name,
          },
          baseline: DEMO_BASELINE,
          // Rate procurement (M15, B259): up to seven suppliers for the DG export's sea freight, and the
          // quote drafted once five sea offers are in and every leg has a price (B260: the freight leg's
          // offers count); the pasted WhatsApp one prices it again.
          procurement: {
            partnersPerRequest: 7,
            minResponsesToProceed: 5,
            // The legs the demo company does itself, at its own prices (B260).
            ownTariff: [
              {
                leg: 'origin',
                modes: ['sea_fcl'],
                label: 'Export customs and trucking to Jebel Ali',
                amountMinor: 65_000,
                currency: 'AED',
                basis: 'per_container',
                vatCategory: 'zero',
              },
              {
                leg: 'destination_clearance',
                modes: [],
                label: 'Import customs clearance in Dubai',
                amountMinor: 35_000,
                currency: 'AED',
                basis: 'per_shipment',
                vatCategory: 'standard',
              },
              {
                leg: 'destination_delivery',
                modes: ['air'],
                label: 'Delivery in Dubai',
                amountMinor: 30_000,
                currency: 'AED',
                basis: 'per_shipment',
                vatCategory: 'zero',
              },
            ],
          },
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
    const [whatsapp] = await tx
      .insert(s.connections)
      .values({
        tenantId,
        kind: 'whatsapp_simulator',
        status: 'connected',
        displayName: 'WhatsApp Business',
        config: { adapter: 'simulator', phoneNumber: DEMO_TENANT.whatsappNumber },
      })
      .returning({ id: s.connections.id });
    await tx.insert(s.connections).values([
      {
        tenantId,
        kind: 'zoho_books',
        status: 'connected',
        displayName: 'Zoho Books',
        config: { adapter: 'export', purpose: 'posting approved invoices' },
      },
      {
        // B102: Nawfel forwards a real quote request or B/L from his phone during a meeting. The demo
        // mailbox stays the outbound connection, so demo outbound safety is unchanged.
        tenantId,
        kind: 'forwarding',
        status: 'connected',
        displayName: 'Email forwarding',
        config: {
          address: 'demo@usemarsa.com',
          allowedSenderDomains: [],
          allowedSenderAddresses: ['nawfel@usemarsa.com', 'nbacha59@gmail.com'],
        },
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
        whatsappConnectionId: whatsapp!.id,
        whatsappNumber: DEMO_TENANT.whatsappNumber,
      },
      ALL_DEMO_ORGANIZATIONS,
      buildDemoDataset(options.seed ?? 43),
    );

    await insertPricing(tx as unknown as Database, { tenantId, anchor: options.anchor, organizations });
    await linkQuoteRates(tx as unknown as Database, { tenantId });
    await insertRateMemory(tx as unknown as Database, { tenantId, anchor: options.anchor, organizations });
    await insertAdvisories(tx as unknown as Database, { tenantId, anchor: options.anchor, organizations });
    await insertKnowledge(tx as unknown as Database, {
      tenantId,
      organizations,
      now: at(options.anchor, { days: -30, at: '09:00' }),
    });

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

    // 120 days of daily figures (09 §1.6 metric snapshots), rolled up from the rows like metrics.rollup.
    const snapshotScope = tenantScopeOn(tx as unknown as Database, systemContext(tenantId, traceId));
    const today = anchorDate(options.anchor, 0);
    for (let d = 1; d <= 120; d++) {
      const date = addDays(today, -d);
      await saveSnapshot(snapshotScope, {
        date,
        metrics: await metrics.dailySnapshot(snapshotScope, date, DEMO_TENANT.timezone),
      });
    }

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
