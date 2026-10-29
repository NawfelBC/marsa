import { callAi, type AiRuntime } from '@marsa/ai';
import { portLocation } from '@marsa/core/geo';
import { resolveLocation } from '@marsa/core/locations';
import { localDateString } from '@marsa/core/time';
import { toMilestone, zoneOffsetMinutes, type Milestone, type SourceEvent } from '@marsa/core/tracking';
import { documentsRepo, inboxRepo, shipmentsRepo, type TenantDb } from '@marsa/db';
import { AiUnavailable } from '../operations-coordinator/process-message';

// Where milestones come from (FEATURES-WOW §6.1). For now one source: the emails and documents Marsa
// already reads. Behind this small interface, an aggregator, DCSA line APIs or AIS can be added later
// without touching the milestone model, the free-time engine or the UI. A fake serves the tests.

export interface MilestoneReport {
  shipmentId: string;
  milestones: Milestone[];
  /** When the report arrived (the email's or document's receipt): the newer wins a conflict. */
  receivedAt: Date;
  messageId?: string | null;
  documentId?: string | null;
  /** "carrier email from MSC", "arrival notice": where the timeline says it came from. */
  from: string;
}

export type TrackingTrigger = { messageId: string } | { documentId: string };

export interface TrackingSource {
  readonly name: string;
  read(trigger: TrackingTrigger): Promise<MilestoneReport[]>;
}

/** The tests' source: hands back the reports it was given for a trigger. */
export function fakeTrackingSource(reports: Map<string, MilestoneReport[]>): TrackingSource {
  return {
    name: 'fake',
    read: async (t) => reports.get('messageId' in t ? t.messageId : t.documentId) ?? [],
  };
}

export interface EmailSourceDeps {
  scope: TenantDb;
  ai: AiRuntime;
  timeZone: string;
  anchor?: Date | null;
  jobId?: string;
}

type Field<T> = {
  value: T | null;
  confidence: number;
  source: { quote: string | null; page: number | null };
};
const val = <T>(f: unknown): T | null =>
  f && typeof f === 'object' && 'value' in f ? ((f as Field<T>).value ?? null) : null;
const quoteOf = (f: unknown): { quote: string; page: number | null } | null => {
  const s = f && typeof f === 'object' && 'source' in f ? (f as Field<unknown>).source : null;
  return s?.quote ? { quote: s.quote, page: s.page ?? null } : null;
};

const SOURCE_OF = {
  sea_carrier: 'carrier_email',
  airline: 'airline_email',
  road_carrier: 'road_email',
  unknown: 'carrier_email',
} as const;

/** The email source: status emails read by the model (status words + quotes), documents by code. */
export function emailTrackingSource(deps: EmailSourceDeps): TrackingSource {
  const { scope } = deps;
  return {
    name: 'email',
    async read(trigger) {
      if ('messageId' in trigger) return fromMessage(deps, trigger.messageId);
      const doc = await documentsRepo.getDocument(scope, trigger.documentId);
      if (!doc?.shipmentId || !doc.extracted) return [];
      const e = doc.extracted as Record<string, unknown>;
      const offset = zoneOffsetMinutes(doc.createdAt, deps.timeZone);
      if (doc.docType === 'arrival_notice') {
        const eta = val<string>(e.eta);
        const evidence = quoteOf(e.eta);
        if (!eta || !evidence) return [];
        const port = val<string>(e.portOfDischarge);
        const m = toMilestone(
          {
            source: 'arrival_notice',
            status: 'arrived',
            classifier: 'estimated',
            time: eta,
            locationCode: port ? resolveLocation(port, 'sea_fcl') : null,
            locationName: (port ? portLocation(resolveLocation(port, 'sea_fcl') ?? '')?.name : null) ?? port,
            containerNumber: null,
            vessel: val<string>(e.vessel),
            voyage: val<string>(e.voyage),
            flight: null,
            evidence,
          },
          offset,
        );
        return m
          ? [
              {
                shipmentId: doc.shipmentId,
                milestones: [m],
                receivedAt: doc.createdAt,
                documentId: doc.id,
                from: 'arrival notice',
              },
            ]
          : [];
      }
      if (doc.docType === 'delivery_order') {
        // A delivery order carries no event time: the release is dated by when it reached us (a fact).
        const number = val<string>(e.doNumber);
        const received = localDateString(doc.createdAt, deps.timeZone);
        const m = toMilestone(
          {
            source: 'delivery_order',
            status: 'released',
            classifier: 'actual',
            time: received,
            locationCode: null,
            locationName: null,
            containerNumber: null,
            vessel: null,
            voyage: null,
            flight: null,
            evidence: {
              quote: number ? `Delivery order ${number}` : 'Delivery order',
              page: quoteOf(e.doNumber)?.page ?? null,
            },
          },
          offset,
        );
        return m
          ? [
              {
                shipmentId: doc.shipmentId,
                milestones: [m],
                receivedAt: doc.createdAt,
                documentId: doc.id,
                from: 'delivery order',
              },
            ]
          : [];
      }
      return [];
    },
  };
}

async function fromMessage(deps: EmailSourceDeps, messageId: string): Promise<MilestoneReport[]> {
  const { scope } = deps;
  const m = await inboxRepo.getForProcessing(scope, messageId);
  if (!m?.shipmentId) return [];
  const shipment = await shipmentsRepo.getShipment(scope, m.shipmentId);
  if (!shipment) return [];
  const receivedAt = m.receivedAt ?? m.createdAt;
  const today = localDateString(receivedAt, deps.timeZone);
  const answer = await callAi(deps.ai, {
    ctx: {
      tenantId: scope.tenantId,
      traceId: scope.ctx.traceId,
      crewRoleKey: 'operations_coordinator',
      anchor: deps.anchor ?? null,
    },
    promptKey: 'tracking.extract_milestones',
    input: {
      from: { address: m.fromAddress, name: m.fromName },
      subject: m.subject,
      bodyText: (m.bodyText ?? '').slice(0, 12_000),
      messageDate: `${today} (${new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${today}T12:00:00Z`))})`,
      expectedRefs: [shipment.ref, ...shipment.refsNormalized].slice(0, 20),
    },
    subject: { type: 'message', id: m.id },
    ...(deps.jobId ? { jobId: deps.jobId } : {}),
  });
  if (!answer.ok) {
    if (answer.error.retryable) throw new AiUnavailable(answer.error.message);
    return [];
  }
  if (!answer.data.isStatusUpdate) return [];
  const source = SOURCE_OF[answer.data.sourceKind];
  const offset = zoneOffsetMinutes(receivedAt, deps.timeZone);
  const mode = shipment.mode;
  const milestones = answer.data.events
    .map((e): SourceEvent | null => {
      const evidence = quoteOf(e.time);
      if (!e.time.value || !evidence) return null;
      const place = e.location.value;
      const code = e.locode.value ?? (place ? resolveLocation(place, mode) : null);
      return {
        source,
        status: e.status,
        classifier: e.classifier,
        time: e.time.value,
        locationCode: code,
        // The port's own name when the code is known ("Ningbo", not "Ningbo, China (CNNGB)").
        locationName: (code ? portLocation(code)?.name : null) ?? place,
        containerNumber: e.containerNumber.value,
        vessel: e.vessel.value,
        voyage: e.voyage.value,
        flight: e.flight.value,
        evidence,
      };
    })
    .filter((e): e is SourceEvent => e !== null)
    .map((e) => toMilestone(e, offset))
    .filter((x): x is Milestone => x !== null);
  if (milestones.length === 0) return [];
  const sender = m.fromName ?? m.fromAddress;
  return [
    {
      shipmentId: shipment.id,
      milestones,
      receivedAt,
      messageId: m.id,
      from: sender
        ? `${source === 'airline_email' ? 'airline' : 'carrier'} email from ${sender}`
        : 'carrier email',
    },
  ];
}
