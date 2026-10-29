import { DirectoryFixtureStore, ProviderSet, promptRegistry, SpendCache, type AiRuntime } from '@marsa/ai';
import { fixedClock } from '@marsa/core/clock';
import { DEFAULT_RULES, type Rules } from '@marsa/core/rules';
import {
  approvalsRepo,
  forTenant,
  liveRepo,
  organizationsRepo,
  shipmentViewsRepo,
  shipmentsRepo,
  systemContext,
  trackingRepo,
  type TenantDb,
} from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, testDb, type TestTenant } from '@marsa/db/testing';
import type { InternalMessage, Notifier } from '@marsa/integrations';
import { newTraceId } from '@marsa/core/trace';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { scanFreeTime } from './free-time-scan';
import { readTracking, recordReport } from './record';
import { emailTrackingSource, fakeTrackingSource, type MilestoneReport } from './source';
import { toMilestone } from '@marsa/core/tracking';

// Tracking (FEATURES-WOW §6): a carrier email becomes milestones with evidence (fake AI provider, the
// recorded Gemini answer), the shipment's dates and stage move in code, a slipping ETA drafts a heads-up
// for approval, an arrival notice gives the free days, and the free-time watch alerts at 3, 1 and 0 days
// with a fake clock: each once, the customer's note once, nothing assumed when the free days are unknown.
// MARSA_RECORD=1 (with GEMINI_API_KEY) records the extraction again.

const RECORD = process.env.MARSA_RECORD === '1';
if (RECORD) vi.setConfig({ testTimeout: 120_000 });
const FIXTURES = new URL('../../../fixtures/', import.meta.url).pathname;
const db = testDb();
afterAll(() => db.close());
const TZ = 'Asia/Dubai';
const clock = fixedClock('2026-10-21T12:00:00Z');
const notes: InternalMessage[] = [];
const notifier: Notifier = {
  notify: async (m) => {
    notes.push(m);
    return { emailed: [], notified: [] };
  },
};
const runtime: AiRuntime = {
  db,
  providers: new ProviderSet(
    {
      AI_PROVIDER: RECORD ? 'fake' : 'gemini',
      GEMINI_API_KEY: RECORD ? process.env.GEMINI_API_KEY : 'unused-offline',
      AI_MODEL_FAST: process.env.AI_MODEL_FAST,
      AI_MODEL_SMART: process.env.AI_MODEL_SMART,
      AI_OFFLINE_MODE: !RECORD,
      AI_FAKE_MODE: RECORD ? 'record' : 'replay',
      GEMINI_INLINE_MAX_BYTES: 20_000_000,
    },
    { fixtureStore: new DirectoryFixtureStore(`${FIXTURES}recordings`) },
  ),
  registry: promptRegistry(),
  pricing: {},
  now: () => clock.now(),
  sleep: async () => {},
  spendCache: new SpendCache(0),
};

let t: TestTenant;
let scope: TenantDb;
let customerId: string;
let shipmentId: string;
let connectionId: string;
const sent: Array<[string, Record<string, unknown>]> = [];
const rules: Rules = { ...DEFAULT_RULES, tracking: { ...DEFAULT_RULES.tracking } };
const deps = () => ({
  scope,
  notifier,
  rules,
  now: clock.now(),
  timeZone: TZ,
  send: async (job: string, payload: Record<string, unknown>) => {
    sent.push([job, payload]);
  },
});

beforeAll(async () => {
  t = await createTestTenant(db);
  scope = forTenant(db, systemContext(t.id, newTraceId(), 'operations_coordinator'));
  const org = await organizationsRepo.createOrganization(scope, {
    name: 'Al Noor Trading',
    kind: 'customer',
    emails: ['ops@alnoor.example'],
  });
  customerId = org.id;
  const [conn] = await rawDb(db)
    .insert(schema.connections)
    .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Mail' })
    .returning({ id: schema.connections.id });
  connectionId = conn!.id;
  await rawDb(db).insert(schema.contacts).values({
    tenantId: t.id,
    organizationId: customerId,
    name: 'Omar Haddad',
    email: 'omar@alnoor.example',
    isPrimary: true,
  });
  const [s] = await rawDb(db)
    .insert(schema.shipments)
    .values({
      tenantId: t.id,
      ref: 'KCS-T1',
      mode: 'sea_fcl',
      direction: 'import',
      stage: 'documents_pending',
      customerId,
      originCode: 'CNNGB',
      originName: 'Ningbo',
      destinationCode: 'AEJEA',
      destinationName: 'Jebel Ali',
      etd: new Date('2026-10-21T00:00:00Z'),
      eta: new Date('2026-10-27T12:00:00Z'),
      containers: [{ number: 'MSCU6612083', type: '40HC' }],
      refsNormalized: ['MEDUQ4417286', 'MSCU6612083'],
    })
    .returning();
  shipmentId = s!.id;
});

async function carrierEmail(): Promise<string> {
  const [m] = await rawDb(db)
    .insert(schema.messages)
    .values({
      tenantId: t.id,
      channel: 'email',
      direction: 'inbound',
      status: 'processed',
      classification: 'shipment_update',
      connectionId,
      externalId: 'msc-departure-1',
      fromAddress: 'noreply@msc.com',
      fromName: 'MSC Notifications',
      subject: 'MSC Tracking: Vessel departure – B/L MEDUQ4417286',
      bodyText:
        'Dear Customer,\n\nPlease note the following update for your shipment under B/L MEDUQ4417286.\n\nEvent: Vessel departure\nVessel / Voyage: MSC AURORA / FE243W\nPort: Ningbo, China (CNNGB)\nDate/Time: 21-Oct-2026 14:00 (local)\nContainer: MSCU6612083\n\nEstimated arrival Jebel Ali: 29-Oct-2026.\n\nThis is an automated message.',
      shipmentId,
      receivedAt: new Date('2026-10-21T11:00:00Z'),
    })
    .returning();
  return m!.id;
}

describe('milestones from a carrier email', () => {
  it('records departure and ETA with evidence, moves the shipment in code, warns the customer for approval', async () => {
    const messageId = await carrierEmail();
    const source = emailTrackingSource({ scope, ai: runtime, timeZone: TZ });
    const [outcome] = await readTracking(deps(), source, { messageId });
    expect(outcome).toMatchObject({ added: 2, stage: 'in_transit', etaShiftHours: 48 });
    const stored = await trackingRepo.milestonesOf(scope, shipmentId);
    expect(stored.map((m) => [m.kind, m.classifier, m.source])).toEqual([
      ['departed', 'actual', 'carrier_email'],
      ['arrived', 'estimated', 'carrier_email'],
    ]);
    expect(stored[0]!.evidence.quote).toMatch(/21-Oct-2026 14:00/);
    expect(stored.every((m) => m.messageId === messageId)).toBe(true);
    const s = await shipmentsRepo.getShipment(scope, shipmentId);
    expect(s).toMatchObject({ stage: 'in_transit', statusFlag: 'attention' });
    expect(s!.atd?.toISOString()).toBe('2026-10-21T10:00:00.000Z');
    expect(s!.eta?.toISOString()).toBe('2026-10-29T12:00:00.000Z');
    // The heads-up is a draft waiting for a person, in code's words.
    const approval = await approvalsRepo.getApproval(scope, outcome!.delayApprovalId!);
    expect(approval).toMatchObject({
      kind: 'send_email',
      status: 'pending',
      crewRoleKey: 'shipment_controller',
    });
    expect(JSON.stringify(approval!.payload)).toContain('2 days later');
    // The timeline and the Live trace.
    const events = await shipmentsRepo.listShipmentEvents(scope, shipmentId);
    expect(events.map((e) => e.kind)).toEqual(
      expect.arrayContaining(['transport_milestone', 'stage_changed']),
    );
    const trace = await liveRepo.traceFor(scope, { approvalId: outcome!.delayApprovalId! });
    expect(trace?.steps.map((x) => x.label)).toEqual([
      'Read the carrier email from MSC Notifications',
      'Departed Ningbo · Wed 21 Oct 14:00',
      'Arrives Jebel Ali · Thu 29 Oct',
      'ETA Thu 29 Oct saved on KCS-T1',
    ]);
    // The same email read again changes nothing.
    expect((await readTracking(deps(), source, { messageId }))[0]?.added ?? 0).toBe(0);
  });

  it('an arrival notice outranks an email; a disagreement keeps both reports', async () => {
    const m = toMilestone({
      source: 'arrival_notice',
      status: 'arrived',
      classifier: 'estimated',
      time: '2026-10-30',
      locationCode: 'AEJEA',
      locationName: 'Jebel Ali',
      containerNumber: null,
      vessel: null,
      voyage: null,
      flight: null,
      evidence: { quote: 'ETA: 30 OCT 2026' },
    })!;
    await recordReport(deps(), {
      shipmentId,
      milestones: [m],
      receivedAt: new Date('2026-10-20T08:00:00Z'),
      from: 'arrival notice',
    });
    const s = await shipmentsRepo.getShipment(scope, shipmentId);
    expect(s!.eta?.toISOString()).toBe('2026-10-30T12:00:00.000Z');
    const estimates = (await trackingRepo.milestonesOf(scope, shipmentId)).filter(
      (x) => x.classifier === 'estimated',
    );
    expect(estimates).toHaveLength(2);
  });
});

describe('free time with a fake clock', () => {
  const report = (kind: 'vessel_arrived' | 'discharged', time: string): MilestoneReport => ({
    shipmentId,
    milestones: [
      toMilestone({
        source: 'carrier_email',
        status: kind,
        classifier: 'actual',
        time,
        locationCode: 'AEJEA',
        locationName: 'Jebel Ali',
        containerNumber: kind === 'discharged' ? 'MSCU6612083' : null,
        vessel: null,
        voyage: null,
        flight: null,
        evidence: { quote: `${kind} ${time}` },
      })!,
    ],
    receivedAt: new Date(`${time}Z`),
    from: 'carrier email from MSC',
  });

  it('unknown free days ask a person once, and nothing is assumed', async () => {
    clock.set('2026-10-24T06:00:00Z');
    const source = fakeTrackingSource(
      new Map([
        [
          'm-arrive',
          [report('vessel_arrived', '2026-10-24T03:00:00'), report('discharged', '2026-10-24T07:00:00')],
        ],
      ]),
    );
    const outcomes = await readTracking(deps(), source, { messageId: 'm-arrive' });
    expect(outcomes.map((o) => o.stage)).toEqual(['arrived', null]);
    expect(sent).toContainEqual(['requirements.scan', { shipmentId }]);
    notes.length = 0;
    expect(await scanFreeTime(deps())).toMatchObject({ alerts: 0, unknown: 1, drafts: [] });
    expect(notes[0]?.title).toBe('Free time unknown: MSCU6612083 on KCS-T1');
    expect(await scanFreeTime(deps())).toMatchObject({ alerts: 0, unknown: 0 });
  });

  it('with the arrival notice: alerts at 3, 1 and 0 days, each once; the customer note once', async () => {
    const [file] = await rawDb(db)
      .insert(schema.files)
      .values({
        tenantId: t.id,
        storageKey: `test/${t.id}/an.pdf`,
        filename: 'arrival-notice.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 1,
        sha256: 'an',
        source: 'upload',
      })
      .returning();
    const f = (value: unknown, quote: string) => ({ value, confidence: 0.95, source: { quote, page: 1 } });
    await rawDb(db)
      .insert(schema.documents)
      .values({
        tenantId: t.id,
        fileId: file!.id,
        shipmentId,
        docType: 'arrival_notice',
        status: 'extracted',
        extracted: {
          freeTimeDays: f(5, 'Free time: 5 days'),
          charges: [
            {
              description: f('Demurrage per day after free time', 'Demurrage per day after free time'),
              amount: f(450, '450.00'),
              currency: f('AED', 'AED'),
            },
          ],
        },
      });
    // Discharged Sat 24 Oct, 5 free days: last free day Thu 29 Oct.
    const run = async (at: string) => {
      clock.set(at);
      notes.length = 0;
      return scanFreeTime(deps());
    };
    expect(await run('2026-10-25T06:00:00Z')).toMatchObject({ alerts: 0 });
    // The list reads the same clocks: on 25 Oct (4 days left) no chip; within the window a warning.
    const rows = async () =>
      (
        await shipmentViewsRepo.listRows(scope, {
          filter: { freeTime: true },
          now: clock.now(),
          timeZone: TZ,
        })
      ).rows;
    expect(await rows()).toEqual([]);
    const three = await run('2026-10-26T06:00:00Z');
    const [row] = await rows();
    expect(row).toMatchObject({ ref: 'KCS-T1', freeTime: { label: '3 days free', tone: 'warn' } });
    // The delay heads-up waiting for approval ranks first (3); the warning alone would rank 4.
    expect(row!.state.urgency).toBe(3);
    expect(three).toMatchObject({ alerts: 1 });
    expect(three.drafts).toHaveLength(1);
    expect(notes.filter((n) => n.kind === 'free_time').map((n) => n.title)).toEqual([
      'KCS-T1 · MSCU6612083: 3 days of free time left',
    ]);
    expect(notes[0]?.body).toContain('AED 450 a day');
    const draft = await approvalsRepo.getApproval(scope, three.drafts[0]!);
    expect(draft).toMatchObject({ kind: 'send_email', status: 'pending' });
    expect(JSON.stringify(draft!.payload)).toContain(
      'please arrange collection of container MSCU6612083 by Thu 29 Oct',
    );
    expect(await run('2026-10-27T06:00:00Z')).toMatchObject({ alerts: 0 });
    expect(await run('2026-10-28T06:00:00Z')).toMatchObject({ alerts: 1, drafts: [] });
    expect(await run('2026-10-29T06:00:00Z')).toMatchObject({ alerts: 1, drafts: [] });
    expect(notes.filter((n) => n.kind === 'free_time').map((n) => n.title)).toEqual([
      'KCS-T1 · MSCU6612083: last free day today',
    ]);
    expect(await run('2026-10-29T09:00:00Z')).toMatchObject({ alerts: 0 });
    const alerts = await rawDb(db)
      .select()
      .from(schema.freeTimeAlerts)
      .where(and(eq(schema.freeTimeAlerts.tenantId, t.id), eq(schema.freeTimeAlerts.clock, 'demurrage')));
    expect(alerts.map((a) => a.threshold).sort()).toEqual([-1, 0, 1, 3]);
  });
});
