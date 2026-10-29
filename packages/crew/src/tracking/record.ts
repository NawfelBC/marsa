import { formatNumber } from '@marsa/core/format';
import type { Rules } from '@marsa/core/rules';
import { localDateString } from '@marsa/core/time';
import { etaShiftHours, milestoneTitle, shipmentUpdate, type StoredMilestone } from '@marsa/core/tracking';
import { chasesRepo, shipmentsRepo, tenantsRepo, trackingRepo, writeAudit, type TenantDb } from '@marsa/db';
import type { Notifier } from '@marsa/integrations';
import type { Logger } from '@marsa/observability';
import { recordTask } from '../shared/live';
import { proposeApproval } from '../shared/propose';
import type { MilestoneReport, TrackingSource, TrackingTrigger } from './source';

// What the crew does with a milestone (FEATURES-WOW §6.1–6.2): store it with its evidence, update the
// shipment's dates and stage in code, show it on the timeline and on Live, warn the customer (for
// approval) when the carrier's ETA moves by more than the tenant's threshold, and start the next steps:
// on arrival the document check, on delivery or empty return the money review.

export interface TrackingDeps {
  scope: TenantDb;
  notifier: Notifier;
  rules: Rules;
  now: Date;
  timeZone: string;
  log?: Logger;
  /** Queues the follow-up work a milestone starts (requirements, money review). */
  send?: (
    job: 'requirements.scan' | 'margin.scan_closing',
    payload: Record<string, unknown>,
  ) => Promise<void>;
}

export interface RecordOutcome {
  added: number;
  stage: string | null;
  etaShiftHours: number | null;
  delayApprovalId: string | null;
}

const day = (d: Date, tz: string) =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: tz })
    .format(d)
    .replace(',', '');
const when = (m: StoredMilestone, tz: string) =>
  m.dateOnly
    ? day(m.at, tz)
    : `${day(m.at, tz)} ${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: tz }).format(m.at)}`;

/** Reads a trigger through the source and records every report it gives. */
export async function readTracking(
  deps: TrackingDeps,
  source: TrackingSource,
  trigger: TrackingTrigger,
): Promise<RecordOutcome[]> {
  if (!deps.rules.tracking.enabled) return [];
  const reports = await source.read(trigger);
  const out: RecordOutcome[] = [];
  for (const r of reports) out.push(await recordReport(deps, r));
  return out;
}

export async function recordReport(deps: TrackingDeps, report: MilestoneReport): Promise<RecordOutcome> {
  const { scope, timeZone } = deps;
  const none: RecordOutcome = { added: 0, stage: null, etaShiftHours: null, delayApprovalId: null };
  const shipment = await shipmentsRepo.getShipment(scope, report.shipmentId);
  if (!shipment) return none;
  const added = await trackingRepo.recordMilestones(scope, {
    shipmentId: shipment.id,
    milestones: report.milestones,
    receivedAt: report.receivedAt,
    messageId: report.messageId ?? null,
    documentId: report.documentId ?? null,
  });
  const all = await trackingRepo.milestonesOf(scope, shipment.id);
  const update = shipmentUpdate(
    { stage: shipment.stage, etd: shipment.etd, eta: shipment.eta, atd: shipment.atd, ata: shipment.ata },
    all,
    {
      originCode: shipment.originCode,
      destinationCode: shipment.destinationCode,
      originName: shipment.originName,
      destinationName: shipment.destinationName,
    },
  );
  if (added.length === 0) {
    // Nothing new, but a retry after a failure must still bring the shipment's dates and stage up to the
    // stored milestones (no second timeline line, no second warning).
    if (Object.keys(update).length > 0)
      await trackingRepo.applyMilestones(scope, {
        shipmentId: shipment.id,
        update,
        timeline: null,
        actorRoleKey: 'operations_coordinator',
      });
    return none;
  }

  const titles = added.map((m) => `${milestoneTitle(m)} ${when(m, timeZone)}`);
  await trackingRepo.applyMilestones(scope, {
    shipmentId: shipment.id,
    update,
    timeline: {
      title: titles.join(' · '),
      body: `From the ${report.from}: “${added[0]!.evidence.quote.slice(0, 200)}”`,
      occurredAt: report.receivedAt,
    },
    messageId: report.messageId ?? null,
    documentId: report.documentId ?? null,
    actorRoleKey: 'operations_coordinator',
  });

  // A carrier moving the ETA by more than the threshold: a short heads-up for the customer, for approval.
  const shift = update.eta ? etaShiftHours(shipment.eta, update.eta) : null;
  let delayApprovalId: string | null = null;
  if (shift !== null && Math.abs(shift) > deps.rules.tracking.delayThresholdHours && update.eta) {
    delayApprovalId = await warnCustomer(deps, {
      shipment,
      previousEta: shipment.eta!,
      eta: update.eta,
      shiftHours: shift,
      from: report.from,
      receivedAt: report.receivedAt,
    });
  }

  await recordTask(
    scope,
    {
      roleKey: 'operations_coordinator',
      kind: 'milestone.record',
      title: `${shipment.ref} · ${report.from}`,
      subjectType: 'shipment',
      subjectId: shipment.id,
      href: `/app/shipments/${shipment.ref}`,
      steps: [
        { label: `Read the ${report.from}`, stage: 'read' },
        ...added.map((m) => ({
          label: `${milestoneTitle(m)} · ${when(m, timeZone)}`,
          stage: 'extract',
          refs: [
            {
              kind: 'quote' as const,
              source: report.documentId ? ('document' as const) : ('message' as const),
              id: (report.documentId ?? report.messageId)!,
              field: m.kind,
              text: m.evidence.quote,
              ...(m.evidence.page ? { page: m.evidence.page } : {}),
            },
          ],
        })),
        {
          label: update.eta
            ? `ETA ${day(update.eta, timeZone)} saved on ${shipment.ref}`
            : `Saved on ${shipment.ref}`,
          stage: 'link',
        },
      ],
      summary: delayApprovalId ? 'Delay heads-up drafted for the customer' : `Saved on ${shipment.ref}`,
      approvalId: delayApprovalId,
    },
    deps.log,
  );
  await writeAudit(scope, {
    action: 'milestone.recorded',
    summary: `Operations Coordinator saved ${titles.join(', ')} on ${shipment.ref} (from the ${report.from})`,
    subjectType: 'shipment',
    subjectId: shipment.id,
    details: { milestones: added.map((m) => m.id), update: Object.keys(update) },
    feed: true,
  });

  // The next steps, by the existing jobs and rules (no new AI).
  if (update.stage === 'arrived') await deps.send?.('requirements.scan', { shipmentId: shipment.id });
  if (
    update.stage === 'delivered' ||
    added.some((m) => m.kind === 'empty_returned' && m.classifier === 'actual')
  )
    await deps.send?.('margin.scan_closing', { shipmentId: shipment.id });

  return { added: added.length, stage: update.stage ?? null, etaShiftHours: shift, delayApprovalId };
}

async function warnCustomer(
  deps: TrackingDeps,
  input: {
    shipment: NonNullable<Awaited<ReturnType<typeof shipmentsRepo.getShipment>>>;
    previousEta: Date;
    eta: Date;
    shiftHours: number;
    from: string;
    receivedAt: Date;
  },
): Promise<string | null> {
  const { scope, timeZone } = deps;
  const { shipment } = input;
  // The shipment is flagged whatever happens next: a person looks at a slipping arrival.
  await trackingRepo.flagForDelay(scope, shipment.id, deps.now);
  if (!shipment.customerId) return null;
  const contact = await chasesRepo.chaseContact(scope, {
    organizationId: shipment.customerId,
    shipmentId: shipment.id,
  });
  if (!contact?.email) return null;
  const later = input.shiftHours > 0;
  const hours = Math.abs(input.shiftHours);
  const amount =
    hours >= 48 ? `${formatNumber(Math.round(hours / 24))} days` : `${formatNumber(hours)} hours`;
  const route = [shipment.originName, shipment.destinationName].filter(Boolean).join(' → ');
  const place = shipment.destinationName ?? 'destination';
  // Code's words, from the stored facts: nothing here is written by a model.
  const body = [
    `Dear ${contact.name ?? `${contact.organizationName} team`},`,
    '',
    `A quick heads-up on ${shipment.ref}${route ? ` (${route})` : ''}: the carrier now expects it at ${place} on ${day(input.eta, timeZone)}, ${amount} ${later ? 'later' : 'earlier'} than the ${day(input.previousEta, timeZone)} we last shared.`,
    '',
    `This comes from the ${input.from} received on ${day(input.receivedAt, timeZone)}. We are following it and will tell you if it changes again.`,
    '',
    'Best regards,',
    (await tenantsRepo.getTenant(scope)).name,
  ].join('\n');
  const result = await proposeApproval(
    {
      scope,
      notifier: deps.notifier,
      rules: deps.rules,
      now: deps.now,
      ...(deps.log ? { log: deps.log } : {}),
    },
    {
      crewRoleKey: 'shipment_controller',
      kind: 'send_email',
      title: `Delay heads-up: ${shipment.ref} now ${day(input.eta, timeZone)}`,
      summary: `${contact.organizationName} · ETA moved ${amount} ${later ? 'later' : 'earlier'}`,
      payload: {
        message: {
          channel: 'email',
          fromMailboxId: contact.mailboxId,
          to: [{ email: contact.email, name: contact.name, contactId: contact.contactId }],
          subject: `${shipment.ref}: new arrival date ${day(input.eta, timeZone)}`,
          body,
          language: 'en',
        },
      },
      evidence: {
        previousEta: input.previousEta.toISOString(),
        eta: input.eta.toISOString(),
        shiftHours: input.shiftHours,
        source: input.from,
      },
      subjectType: 'shipment',
      subjectId: shipment.id,
      shipmentId: shipment.id,
      organizationId: shipment.customerId,
      idempotencyKey: `delay_warning:${shipment.id}:${localDateString(input.eta, timeZone)}`,
      auditSummary: `Shipment Controller drafted a delay heads-up for ${shipment.ref}`,
    },
  );
  return result.created ? result.id : null;
}
