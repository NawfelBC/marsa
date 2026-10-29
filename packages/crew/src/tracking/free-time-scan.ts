import { formatMoney } from '@marsa/core/format';
import type { Rules } from '@marsa/core/rules';
import {
  alertDue,
  freeTimeClocks,
  perDayRateFromCharges,
  resolveFreeDays,
  type Clock,
  type PerDayRate,
} from '@marsa/core/tracking';
import { chasesRepo, shipmentsRepo, tenantsRepo, trackingRepo, usersRepo, type TenantDb } from '@marsa/db';
import type { Notifier } from '@marsa/integrations';
import type { Logger } from '@marsa/observability';
import { recordTask } from '../shared/live';
import { proposeApproval } from '../shared/propose';

// The Shipment Controller's free-time watch (FEATURES-WOW §6.2), hourly per tenant. For each container
// with a clock running: at 3, 1 and 0 days left (tenant setting) a notification to the shipment's
// assignee and, for the customer, a draft for approval ("please arrange collection" / "please return the
// empty"). A clock whose free days are unknown asks the assignee once to find out; nothing is assumed.

export interface FreeTimeDeps {
  scope: TenantDb;
  notifier: Notifier;
  rules: Rules;
  now: Date;
  timeZone: string;
  log?: Logger;
}

export interface FreeTimeOutcome {
  alerts: number;
  unknown: number;
  drafts: string[];
}

const day = (date: string) =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
    .format(new Date(`${date}T12:00:00Z`))
    .replace(',', '');

export async function scanFreeTime(deps: FreeTimeDeps): Promise<FreeTimeOutcome> {
  const out: FreeTimeOutcome = { alerts: 0, unknown: 0, drafts: [] };
  if (!deps.rules.tracking.enabled) return out;
  for (const shipmentId of await trackingRepo.freeTimeCandidates(deps.scope)) {
    const r = await scanShipment(deps, shipmentId);
    out.alerts += r.alerts;
    out.unknown += r.unknown;
    out.drafts.push(...r.drafts);
  }
  return out;
}

/** The clocks of one shipment with where their free days and rates came from (also for its page). */
export async function shipmentClocks(
  scope: TenantDb,
  rules: Rules,
  shipment: {
    id: string;
    customerId: string | null;
    carrierId: string | null;
    containers: Array<{ number: string }>;
  },
  now: Date,
  timeZone: string,
): Promise<Clock[]> {
  const [milestones, notice] = await Promise.all([
    trackingRepo.milestonesOf(scope, shipment.id),
    trackingRepo.arrivalNoticeFacts(scope, shipment.id),
  ]);
  const t = rules.tracking;
  // The customer's agreement wins over the carrier's.
  const agreement =
    t.agreements.find((a) => a.organizationId === shipment.customerId) ??
    t.agreements.find((a) => a.organizationId === shipment.carrierId) ??
    null;
  const agreedRate: PerDayRate | null =
    agreement?.perDayRateMinor != null
      ? { amountMinor: agreement.perDayRateMinor, currency: agreement.currency, source: 'agreement' }
      : null;
  const containers = shipment.containers.map((c) => c.number).filter(Boolean);
  return freeTimeClocks({
    containers,
    milestones,
    demurrage: {
      freeDays: resolveFreeDays({
        arrivalNotice: notice?.freeTimeDays ?? null,
        agreement: agreement?.freeDays ?? null,
        tenantDefault: t.defaultFreeDays,
      }),
      rate: (notice ? perDayRateFromCharges(notice.charges, 'demurrage') : null) ?? agreedRate,
    },
    detention: {
      freeDays: resolveFreeDays({
        arrivalNotice: null,
        agreement: agreement?.detentionFreeDays ?? null,
        tenantDefault: t.defaultDetentionFreeDays,
      }),
      rate: (notice ? perDayRateFromCharges(notice.charges, 'detention') : null) ?? null,
    },
    now,
    timeZone,
  });
}

async function scanShipment(deps: FreeTimeDeps, shipmentId: string): Promise<FreeTimeOutcome> {
  const { scope, rules, now, timeZone } = deps;
  const out: FreeTimeOutcome = { alerts: 0, unknown: 0, drafts: [] };
  const shipment = await shipmentsRepo.getShipment(scope, shipmentId);
  if (!shipment) return out;
  const clocks = await shipmentClocks(scope, rules, shipment, now, timeZone);
  const sent = await trackingRepo.alertsSent(scope, shipmentId);
  const recipients = await assignees(scope, shipment.assignedUserId, rules);
  for (const c of clocks) {
    const key = `${c.container}:${c.kind}`;
    if (c.status === 'unknown') {
      const claimed = await trackingRepo.claimAlert(scope, {
        shipmentId,
        containerNumber: c.container,
        clock: c.kind,
        threshold: -1,
      });
      if (!claimed) continue;
      out.unknown++;
      await notify(deps, recipients, {
        title: `Free time unknown: ${c.container} on ${shipment.ref}`,
        body: `${c.kind === 'demurrage' ? 'Demurrage' : 'Detention'} started ${day(c.startedOn!)}, but no free days are known (no arrival notice, agreement or default). Please ask the carrier; Marsa will not assume any.`,
        link: `/app/shipments/${shipment.ref}`,
      });
      continue;
    }
    const due = alertDue(c, rules.tracking.freeTimeAlertDays, sent.get(key) ?? []);
    if (due === null) continue;
    const alertId = await trackingRepo.claimAlert(scope, {
      shipmentId,
      containerNumber: c.container,
      clock: c.kind,
      threshold: due,
    });
    if (!alertId) continue;
    out.alerts++;
    const left =
      c.daysLeft! > 1
        ? `${c.daysLeft} days of free time left`
        : c.daysLeft === 1
          ? '1 day of free time left'
          : 'last free day today';
    const cost = c.rate ? ` After that ${formatMoney(c.rate.amountMinor, c.rate.currency)} a day.` : '';
    await notify(deps, recipients, {
      title: `${shipment.ref} · ${c.container}: ${left}`,
      body: `${c.kind === 'demurrage' ? 'Demurrage' : 'Detention'}: last free day ${day(c.lastFreeDay!)}.${cost}`,
      link: `/app/shipments/${shipment.ref}`,
    });
    const approvalId = await draftForCustomer(deps, shipment, c);
    if (approvalId) {
      out.drafts.push(approvalId);
      await trackingRepo.setAlertApproval(scope, alertId, approvalId);
    }
    await recordTask(
      scope,
      {
        roleKey: 'shipment_controller',
        kind: 'free_time.check',
        title: `${shipment.ref} · ${c.container} · ${c.kind}`,
        subjectType: 'shipment',
        subjectId: shipment.id,
        href: `/app/shipments/${shipment.ref}`,
        steps: [
          {
            label: `${c.kind === 'demurrage' ? 'Discharged' : 'Picked up'} ${day(c.startedOn!)} · ${c.freeDays!.days} free days`,
            stage: 'read',
            refs: [
              {
                kind: 'rule',
                rule: 'free_time',
                id: null,
                label: `${c.freeDays!.days} free days (${c.freeDays!.source.replace('_', ' ')})`,
              },
            ],
          },
          { label: `Last free day ${day(c.lastFreeDay!)} · ${left}`, stage: 'compute' },
          ...(approvalId ? [{ label: `Note drafted for the customer`, stage: 'draft' }] : []),
        ],
        summary: approvalId ? 'Waiting for your approval' : left,
        approvalId,
      },
      deps.log,
    );
  }
  return out;
}

async function assignees(scope: TenantDb, assignedUserId: string | null, rules: Rules): Promise<string[]> {
  if (assignedUserId) return [assignedUserId];
  if (rules.escalation.operationsUserId) return [rules.escalation.operationsUserId];
  const team = await usersRepo.listUsers(scope);
  return team
    .filter((u) => u.isActive && (u.role === 'owner' || u.role === 'manager'))
    .map((u) => u.id)
    .slice(0, 2);
}

async function notify(
  deps: FreeTimeDeps,
  userIds: string[],
  n: { title: string; body: string; link: string },
) {
  if (userIds.length === 0) return;
  await deps.notifier
    .notify({
      tenantId: deps.scope.tenantId,
      recipients: userIds.map((userId) => ({ userId })),
      channels: ['in_app'],
      kind: 'free_time',
      ...n,
      traceId: deps.scope.ctx.traceId,
    })
    .catch((error: unknown) => deps.log?.warn({ event: 'free_time.notify_failed', err: error }));
}

async function draftForCustomer(
  deps: FreeTimeDeps,
  shipment: NonNullable<Awaited<ReturnType<typeof shipmentsRepo.getShipment>>>,
  c: Clock,
): Promise<string | null> {
  const { scope } = deps;
  if (!shipment.customerId) return null;
  const contact = await chasesRepo.chaseContact(scope, {
    organizationId: shipment.customerId,
    shipmentId: shipment.id,
  });
  if (!contact?.email) return null;
  const tenant = await tenantsRepo.getTenant(scope);
  const demurrage = c.kind === 'demurrage';
  const ask = demurrage
    ? `please arrange collection of container ${c.container} by ${day(c.lastFreeDay!)}`
    : `please return empty container ${c.container} by ${day(c.lastFreeDay!)}`;
  const charge = c.rate
    ? ` After that the line charges ${formatMoney(c.rate.amountMinor, c.rate.currency)} a day in ${c.kind}.`
    : ` After that the line charges ${c.kind} every day.`;
  const body = [
    `Dear ${contact.name ?? `${contact.organizationName} team`},`,
    '',
    `For ${shipment.ref}, ${ask}: that is the last free day.${charge}`,
    '',
    'Please let us know if you need help with the collection.',
    '',
    'Best regards,',
    tenant.name,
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
      title: demurrage
        ? `Free time: ask ${contact.organizationName} to collect ${c.container}`
        : `Free time: ask ${contact.organizationName} to return ${c.container}`,
      summary: `${shipment.ref} · last free day ${day(c.lastFreeDay!)}`,
      payload: {
        message: {
          channel: 'email',
          fromMailboxId: contact.mailboxId,
          to: [{ email: contact.email, name: contact.name, contactId: contact.contactId }],
          subject: `${shipment.ref}: ${demurrage ? 'please collect' : 'please return'} ${c.container} by ${day(c.lastFreeDay!)}`,
          body,
          language: 'en',
        },
      },
      evidence: {
        clock: c.kind,
        container: c.container,
        startedOn: c.startedOn,
        lastFreeDay: c.lastFreeDay,
        freeDays: c.freeDays,
        rate: c.rate,
      },
      subjectType: 'shipment',
      subjectId: shipment.id,
      shipmentId: shipment.id,
      organizationId: shipment.customerId,
      idempotencyKey: `free_time:${shipment.id}:${c.container}:${c.kind}`,
      auditSummary: `Shipment Controller drafted a free-time note for ${shipment.ref} (${c.container})`,
    },
  );
  return result.created ? result.id : null;
}
