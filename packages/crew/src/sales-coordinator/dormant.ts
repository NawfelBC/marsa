import { draftLanguage } from '@marsa/core/drafts';
import { callAi } from '@marsa/ai';
import { displayOrganizationName } from '@marsa/core/names';
import {
  checkinAllowed,
  dormantCustomer,
  lostVolume,
  topCustomers,
  usuallyShipsText,
} from '@marsa/core/sales';
import { localDateString } from '@marsa/core/time';
import { organizationsRepo, salesRepo, tenantsRepo, writeAudit } from '@marsa/db';
import { signatureOf } from '../pricing-officer/price-quote';
import { proposeApproval } from '../shared/propose';
import type { SalesDeps } from './followups';

// Customers gone quiet (02 §3.8, D8): the weekly scan finds regular customers who stopped shipping and
// drafts a check-in for each, kept as a suggestion on the Quotes page. Only a salesperson's "Review
// check-in" turns it into a `send_followup` approval (09 §1.4), so the queue is not filled by the scan.

const DAY = 86_400_000;

const UNIT: Record<string, string> = {
  sea_fcl: 'container',
  sea_lcl: 'LCL shipment',
  air: 'air shipment',
  road: 'truck',
};

export async function scanQuietCustomers(deps: SalesDeps): Promise<{ suggested: number }> {
  const { scope, rules, now } = deps;
  const history = await salesRepo.customerShipments(scope, new Date(now.getTime() - 400 * DAY));
  const byCustomer = new Map<string, typeof history>();
  for (const s of history) byCustomer.set(s.organizationId, [...(byCustomer.get(s.organizationId) ?? []), s]);
  const latest = await salesRepo.latestCheckins(scope);
  const verdicts = [...byCustomer.entries()].map(([id, rows]) => ({
    id,
    rows,
    v: dormantCustomer(
      rows.map((r) => r.at),
      now,
      rules.sales.dormantCustomer,
    ),
  }));
  const tenant = await tenantsRepo.getTenant(scope);
  // "Top 20% by revenue": the last 12 months of invoices, or shipments when there are none.
  const revenue = await salesRepo.revenueByCustomer(
    scope,
    localDateString(new Date(now.getTime() - 365 * DAY), deps.timeZone),
    tenant.currency,
  );
  const top = topCustomers(
    revenue,
    verdicts.filter((x) => x.v.regular).map((x) => ({ id: x.id, perMonth: x.v.perMonth })),
  );
  const signature = await signatureOf(scope, rules, tenant.name);
  let suggested = 0;
  for (const { id, rows, v } of verdicts) {
    if (!v.quiet || v.daysSinceLast === null) continue;
    const last = latest.get(id);
    if (last?.status === 'suggested') continue;
    if (!checkinAllowed(last?.createdAt ?? null, last?.snoozedUntil ?? null, now)) continue;
    const lastAt = rows.reduce((m, r) => (r.at > m ? r.at : m), rows[0]!.at);
    const inRhythm = rows.filter((r) => r.at.getTime() > lastAt.getTime() - 182.5 * DAY);
    // Their usual unit: containers for FCL customers (counted per container), else shipments.
    const modes = new Map<string, number>();
    for (const r of inRhythm) modes.set(r.mode, (modes.get(r.mode) ?? 0) + 1);
    const mode = [...modes.entries()].sort((a, b) => b[1] - a[1])[0]![0];
    const perMonth =
      mode === 'sea_fcl'
        ? inRhythm.filter((r) => r.mode === 'sea_fcl').reduce((s, r) => s + Math.max(1, r.containers), 0) / 6
        : v.perMonth;
    const lanes = new Map<string, number>();
    for (const r of inRhythm)
      if (r.originName && r.destinationName) {
        const lane = `${r.originName} → ${r.destinationName}`;
        lanes.set(lane, (lanes.get(lane) ?? 0) + 1);
      }
    const [lane, laneCount] = [...lanes.entries()].sort((a, b) => b[1] - a[1])[0] ?? [null, 0];
    const usualLane = lane && laneCount * 2 >= inRhythm.length ? lane : null;
    const usually = usuallyShipsText(perMonth, UNIT[mode] ?? 'shipment');
    const org = await organizationsRepo.getOrganization(scope, id);
    if (!org) continue;
    const contacts = await organizationsRepo.listContacts(scope, id);
    const contact =
      contacts.find((c) => c.isPrimary && c.email && !c.optedOutAt) ??
      contacts.find((c) => c.email && !c.optedOutAt) ??
      null;
    const name = displayOrganizationName(org.name);
    const language = draftLanguage(rules, org.preferredLanguage);
    const drafted = await callAi(deps.ai, {
      ctx: {
        tenantId: scope.tenantId,
        traceId: scope.ctx.traceId,
        crewRoleKey: 'sales_coordinator',
        anchor: deps.anchor ?? null,
      },
      promptKey: 'followup.draft',
      input: {
        kind: 'dormant_checkin',
        channel: 'email',
        customer: { name, contactName: contact?.name ?? null, language },
        followupNumber: 1,
        quote: null,
        history: { lastShipment: `${v.daysSinceLast} days ago`, usually, usualLane },
        signature,
      },
      memoryScope: { organizationId: id },
      ...(deps.jobId ? { jobId: deps.jobId } : {}),
    });
    const draft = drafted.ok
      ? { subject: drafted.data.subject, body: drafted.data.body }
      : {
          subject: `Checking in from ${tenant.name}`,
          body: [
            `Dear ${contact?.name ?? `${name} team`},`,
            '',
            `It has been a while since your last shipment with us${usualLane ? ` (${usualLane})` : ''}. Is there anything coming up we can help with?`,
            '',
            signature,
          ].join('\n'),
        };
    const created = await salesRepo.createCheckin(scope, {
      organizationId: id,
      perMonth: Math.round(perMonth * 100) / 100,
      usually,
      usualLane,
      lastShipmentAt: lastAt,
      daysSinceLast: v.daysSinceLast,
      lostVolume: lostVolume(v.perMonth, top.has(id)),
      draft: { ...draft, language, to: contact?.email ?? null },
      now,
    });
    if (created) suggested++;
  }
  if (suggested) {
    await writeAudit(scope, {
      action: 'checkin.drafted',
      summary: `Sales Coordinator found ${suggested} regular customer${suggested === 1 ? '' : 's'} who stopped shipping; check-ins drafted`,
      feed: true,
    });
  }
  return { suggested };
}

export type ReviewCheckinResult =
  { ok: true; approvalId: string } | { ok: false; reason: 'not_found' | 'no_contact' | 'closed' };

/** "Review check-in": the suggestion becomes a `send_followup` approval, from the quotes mailbox. */
export async function reviewCheckin(
  deps: SalesDeps & { mailboxId: string | null },
  checkinId: string,
): Promise<ReviewCheckinResult> {
  const { scope, rules, now } = deps;
  const checkin = await salesRepo.getCheckin(scope, checkinId);
  if (!checkin) return { ok: false, reason: 'not_found' };
  if (checkin.status !== 'suggested') {
    return checkin.approvalId
      ? { ok: true, approvalId: checkin.approvalId }
      : { ok: false, reason: 'closed' };
  }
  if (!checkin.draft.to) return { ok: false, reason: 'no_contact' };
  const org = await organizationsRepo.getOrganization(scope, checkin.organizationId);
  const name = org ? displayOrganizationName(org.name) : 'Customer';
  const result = await proposeApproval(
    { scope, notifier: deps.notifier, rules, now, ...(deps.log ? { log: deps.log } : {}) },
    {
      crewRoleKey: 'sales_coordinator',
      kind: 'send_followup',
      title: `Check-in: ${name}`,
      summary: `Last shipment ${checkin.daysSinceLast} days ago · usually ${checkin.usually}`,
      payload: {
        quoteId: null,
        message: {
          channel: 'email',
          fromMailboxId: deps.mailboxId,
          to: [{ email: checkin.draft.to, name, contactId: null }],
          subject: checkin.draft.subject ?? `Checking in`,
          body: checkin.draft.body,
          language: checkin.draft.language,
        },
      },
      organizationId: checkin.organizationId,
      idempotencyKey: `checkin:${checkin.id}`,
      auditSummary: `Check-in for ${name} put up for approval`,
    },
  );
  await salesRepo.closeCheckin(scope, checkin.id, { status: 'reviewed', approvalId: result.id, now });
  return { ok: true, approvalId: result.id };
}
