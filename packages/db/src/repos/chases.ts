import { ACTIVE_STAGES } from '@marsa/core/shipments';
import type { StatusFlag } from '@marsa/core/enums';
import { and, desc, eq, gte, inArray, isNotNull, ne, or, sql } from 'drizzle-orm';
import { writeAudit } from '../audit';
import { inTransaction, tenantWhere, unwrap, type TenantDb } from '../scope';
import {
  approvals,
  contacts,
  documentRequirements,
  messages,
  organizations,
  shipmentEvents,
  shipments,
} from '../schema';

// The Shipment Controller's data (02 §3.3): missing documents on active shipments with what is already
// known about chasing them, the contact to ask, today's chases per contact, and the shipment flag.

export interface ChaseCandidateRow {
  requirementId: string;
  shipmentId: string;
  docType: string;
  label: string;
  dueAt: Date | null;
  chaseCount: number;
  lastChasedAt: Date | null;
  snoozedUntil: Date | null;
  escalatedAt: Date | null;
  openChase: boolean;
  lastReplyAt: Date | null;
  shipment: {
    ref: string;
    mode: string;
    direction: 'import' | 'export' | 'cross_trade';
    stage: string;
    statusFlag: StatusFlag;
    etd: Date | null;
    eta: Date | null;
    originName: string | null;
    destinationName: string | null;
    containers: Array<{ number: string }>;
    mblNo: string | null;
    awbNo: string | null;
    bookingNo: string | null;
    customerId: string | null;
    shipperId: string | null;
    carrierId: string | null;
    partnerAgentId: string | null;
    assignedUserId: string | null;
  };
}

/** Missing documents on active shipments (one shipment, or all), with their chase history. */
export async function chaseCandidates(
  scope: TenantDb,
  input: { shipmentId?: string; now?: Date } = {},
): Promise<ChaseCandidateRow[]> {
  const now = input.now ?? new Date();
  const forRequirement = (a: typeof approvals) => sql`${a.tenantId} = ${documentRequirements.tenantId}
      and ${a.kind} = 'send_chase'
      and (${a.payload}->>'requirementId' = ${documentRequirements.id}::text
        or ${a.payload}->'alsoRequirementIds' ? ${documentRequirements.id}::text)`;
  // Covered: a chase waiting or on its way; one a person turned down in the last 3 days, or copied to send
  // by hand in the last day (draft-only), is not drafted again straight away.
  const coveredBy = sql<boolean>`exists (
    select 1 from ${approvals}
    where ${forRequirement(approvals)}
      and (${approvals.status} in ('pending', 'approved', 'executing')
        or (${approvals.status} = 'rejected' and ${approvals.decidedAt} > ${now}::timestamptz - interval '72 hours')
        or (${approvals.status} = 'copied' and ${approvals.decidedAt} > ${now}::timestamptz - interval '24 hours')))`;
  // A reply restarts the wait only when it comes from someone a chase for this document was sent to (a
  // carrier's tracking email on the shipment is not the shipper answering).
  const lastReply = sql<Date | null>`(
    select max(${messages.receivedAt}) from ${messages}
    where ${messages.tenantId} = ${documentRequirements.tenantId}
      and ${messages.shipmentId} = ${documentRequirements.shipmentId}
      and ${messages.direction} = 'inbound'
      and ${documentRequirements.lastChasedAt} is not null
      and ${messages.receivedAt} > ${documentRequirements.lastChasedAt}
      and exists (
        select 1 from ${approvals}
        where ${forRequirement(approvals)} and ${approvals.status} = 'executed'
          and (lower(${approvals.payload}->'message'->>'to') = lower(${messages.fromAddress})
            or exists (
              select 1 from jsonb_array_elements(
                case when jsonb_typeof(${approvals.payload}->'message'->'to') = 'array'
                  then ${approvals.payload}->'message'->'to' else '[]'::jsonb end) r
              where lower(r->>'email') = lower(${messages.fromAddress}))))
    )`;
  const rows = await unwrap(scope)
    .select({
      requirementId: documentRequirements.id,
      shipmentId: documentRequirements.shipmentId,
      docType: documentRequirements.docType,
      label: documentRequirements.label,
      dueAt: documentRequirements.dueAt,
      chaseCount: documentRequirements.chaseCount,
      lastChasedAt: documentRequirements.lastChasedAt,
      snoozedUntil: documentRequirements.snoozedUntil,
      escalatedAt: documentRequirements.escalatedAt,
      openChase: coveredBy,
      lastReplyAt: lastReply,
      shipment: {
        ref: shipments.ref,
        mode: shipments.mode,
        direction: shipments.direction,
        stage: shipments.stage,
        statusFlag: shipments.statusFlag,
        etd: shipments.etd,
        eta: shipments.eta,
        originName: shipments.originName,
        destinationName: shipments.destinationName,
        containers: shipments.containers,
        mblNo: shipments.mblNo,
        awbNo: shipments.awbNo,
        bookingNo: shipments.bookingNo,
        customerId: shipments.customerId,
        shipperId: shipments.shipperId,
        carrierId: shipments.carrierId,
        partnerAgentId: shipments.partnerAgentId,
        assignedUserId: shipments.assignedUserId,
      },
    })
    .from(documentRequirements)
    .innerJoin(
      shipments,
      and(
        eq(shipments.id, documentRequirements.shipmentId),
        eq(shipments.tenantId, documentRequirements.tenantId),
      ),
    )
    .where(
      tenantWhere(
        scope,
        documentRequirements.tenantId,
        eq(documentRequirements.status, 'missing'),
        inArray(shipments.stage, ACTIVE_STAGES),
        input.shipmentId ? eq(documentRequirements.shipmentId, input.shipmentId) : undefined,
      ),
    );
  return rows.map((r) => ({
    ...r,
    lastReplyAt: r.lastReplyAt ? new Date(r.lastReplyAt) : null,
    shipment: { ...r.shipment, containers: (r.shipment.containers ?? []) as Array<{ number: string }> },
  })) as ChaseCandidateRow[];
}

export interface ChaseContact {
  /** The address the chase goes to; the key of the daily limit. */
  key: string;
  email: string | null;
  whatsapp: string | null;
  name: string | null;
  contactId: string | null;
  /** The chase goes to a person on file at their own address (the routine-chase policy needs it). */
  knownRecipient: boolean;
  organizationId: string;
  organizationName: string;
  /** The organisation's own language; null when not known (the tenant's default applies). */
  language: 'en' | 'ar' | null;
  /** The mailbox the last email from them came into (the chase replies from it). */
  mailboxId: string | null;
  inReplyToMessageId: string | null;
}

/**
 * Who at the organisation is asked: the contact who last wrote about this shipment first, then the
 * primary contact, then any contact with an email, then the organisation's own address.
 */
export async function chaseContact(
  scope: TenantDb,
  input: { organizationId: string; shipmentId: string },
): Promise<ChaseContact | null> {
  const database = unwrap(scope);
  const [org] = await database
    .select({
      id: organizations.id,
      name: organizations.name,
      emails: organizations.emails,
      language: organizations.preferredLanguage,
    })
    .from(organizations)
    .where(tenantWhere(scope, organizations.tenantId, eq(organizations.id, input.organizationId)))
    .limit(1);
  if (!org) return null;
  const everyone = await database
    .select()
    .from(contacts)
    .where(
      tenantWhere(
        scope,
        contacts.tenantId,
        eq(contacts.organizationId, org.id),
        sql`${contacts.optedOutAt} is null`,
        or(isNotNull(contacts.email), isNotNull(contacts.whatsappPhone)),
      ),
    );
  // A supplier's company address made a contact by 0039 or the partner list (B271, named after the
  // company) is the organisation's own address, not a person: the last writer about the shipment still
  // comes first, and the draft is not addressed to "MSC" as if it were someone's name.
  const people = everyone.filter(
    (p) => !(p.addedBy !== null && p.name.trim().toLowerCase() === org.name.trim().toLowerCase()),
  );
  const domains = (org.emails ?? []).map((e) => e.split('@')[1]?.toLowerCase()).filter(Boolean);
  const recent = await database
    .select({ id: messages.id, from: messages.fromAddress, mailboxId: messages.mailboxId })
    .from(messages)
    .where(
      tenantWhere(
        scope,
        messages.tenantId,
        eq(messages.shipmentId, input.shipmentId),
        eq(messages.direction, 'inbound'),
        isNotNull(messages.fromAddress),
      ),
    )
    .orderBy(desc(messages.receivedAt))
    .limit(20);
  const fromOrg = (address: string | null) => {
    const a = (address ?? '').toLowerCase();
    return people.some((p) => p.email?.toLowerCase() === a) || domains.some((d) => a.endsWith(`@${d}`));
  };
  // The latest of the shipment's emails that came from this organisation.
  const lastFromOrg = recent.find((m) => fromOrg(m.from)) ?? null;
  const person =
    people.find((p) => lastFromOrg && p.email?.toLowerCase() === lastFromOrg.from?.toLowerCase()) ??
    people.find((p) => p.isPrimary && p.email) ??
    people.find((p) => p.email) ??
    people.find((p) => p.whatsappPhone) ??
    null;
  const email = person?.email ?? lastFromOrg?.from ?? org.emails?.[0] ?? null;
  const whatsapp = email ? null : (person?.whatsappPhone ?? null);
  const key = (email ?? whatsapp)?.toLowerCase() ?? null;
  if (!key) return null;
  return {
    key,
    email,
    whatsapp,
    name: person ? (person.salutation ?? person.name) : null,
    contactId: person?.id ?? null,
    knownRecipient:
      person !== null &&
      (email ? person.email?.toLowerCase() === email.toLowerCase() : person.whatsappPhone === whatsapp),
    organizationId: org.id,
    organizationName: org.name,
    language: org.language === 'ar' || org.language === 'en' ? org.language : null,
    mailboxId: lastFromOrg?.mailboxId ?? null,
    inReplyToMessageId: lastFromOrg?.id ?? null,
  };
}

/** Chases drafted since a time, per recipient address (the 2-a-day limit, across shipments). */
export async function chasesDraftedSince(scope: TenantDb, since: Date): Promise<Map<string, number>> {
  const rows = await unwrap(scope)
    .select({
      to: sql<
        string | null
      >`lower(coalesce(${approvals.payload}->'message'->'to'->0->>'email', ${approvals.payload}->'message'->>'to'))`,
      n: sql<number>`count(*)::int`,
    })
    .from(approvals)
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        eq(approvals.kind, 'send_chase'),
        gte(approvals.createdAt, since),
        ne(approvals.status, 'cancelled'),
      ),
    )
    .groupBy(sql`1`);
  return new Map(rows.filter((r) => r.to).map((r) => [r.to!, r.n]));
}

/** "Chase drafted" on the shipment's timeline (02 §3.3 step 4), once per approval and shipment. */
export async function recordChaseDrafted(
  scope: TenantDb,
  input: { shipmentIds: string[]; approvalId: string; title: string; now: Date },
): Promise<void> {
  if (input.shipmentIds.length === 0) return;
  await unwrap(scope)
    .insert(shipmentEvents)
    .values(
      [...new Set(input.shipmentIds)].map((shipmentId) => ({
        tenantId: scope.tenantId,
        shipmentId,
        kind: 'chase_drafted' as const,
        title: input.title,
        actorType: 'crew' as const,
        actorRoleKey: 'shipment_controller' as const,
        approvalId: input.approvalId,
        occurredAt: input.now,
      })),
    )
    .onConflictDoNothing();
}

/**
 * After three chases a person takes over (02 §3.3 step 2): the requirements are marked escalated (so the
 * notification is sent once) and their shipments need attention. Returns the shipments newly escalated.
 */
export async function escalate(scope: TenantDb, requirementIds: string[], now: Date): Promise<string[]> {
  if (requirementIds.length === 0) return [];
  return inTransaction(scope, async (tx) => {
    const rows = await unwrap(tx)
      .update(documentRequirements)
      .set({ escalatedAt: now, updatedAt: now })
      .where(
        tenantWhere(
          tx,
          documentRequirements.tenantId,
          inArray(documentRequirements.id, requirementIds),
          sql`${documentRequirements.escalatedAt} is null`,
        ),
      )
      .returning({ shipmentId: documentRequirements.shipmentId, label: documentRequirements.label });
    const shipmentIds = [...new Set(rows.map((r) => r.shipmentId))];
    if (shipmentIds.length) {
      await unwrap(tx)
        .update(shipments)
        .set({ statusFlag: 'attention', updatedAt: now })
        .where(
          tenantWhere(
            tx,
            shipments.tenantId,
            inArray(shipments.id, shipmentIds),
            eq(shipments.statusFlag, 'ok'),
          ),
        );
    }
    for (const r of rows) {
      await writeAudit(tx, {
        action: 'requirement.escalated',
        summary: `Shipment Controller handed ${r.label} to staff after three chases`,
        subjectType: 'shipment',
        subjectId: r.shipmentId,
      });
    }
    return shipmentIds;
  });
}

/** "Will send tomorrow": no chase for these requirements before the time given. */
export async function snooze(
  scope: TenantDb,
  input: { shipmentId: string; until: Date; now: Date },
): Promise<number> {
  const rows = await unwrap(scope)
    .update(documentRequirements)
    .set({ snoozedUntil: input.until, updatedAt: input.now })
    .where(
      tenantWhere(
        scope,
        documentRequirements.tenantId,
        eq(documentRequirements.shipmentId, input.shipmentId),
        eq(documentRequirements.status, 'missing'),
        isNotNull(documentRequirements.lastChasedAt),
      ),
    )
    .returning({ id: documentRequirements.id });
  return rows.length;
}

const RANK: Record<StatusFlag, number> = { ok: 0, attention: 1, blocked: 2 };

/** Raises a shipment's flag for missing documents; never lowers one another check raised. */
export async function raiseFlag(
  scope: TenantDb,
  input: { shipmentId: string; flag: StatusFlag; now: Date },
): Promise<boolean> {
  if (input.flag === 'ok') return false;
  const lower = (Object.keys(RANK) as StatusFlag[]).filter((f) => RANK[f] < RANK[input.flag]);
  const rows = await unwrap(scope)
    .update(shipments)
    .set({ statusFlag: input.flag, updatedAt: input.now })
    .where(
      tenantWhere(
        scope,
        shipments.tenantId,
        eq(shipments.id, input.shipmentId),
        inArray(shipments.statusFlag, lower),
      ),
    )
    .returning({ id: shipments.id });
  return rows.length > 0;
}

/**
 * Of a chase's requirements, how many are still missing: a chase approved but not yet sent (held for the
 * hour, or approved by policy) is not sent once none is (02 §3.3, D10).
 */
export async function stillMissing(scope: TenantDb, requirementIds: string[]): Promise<number> {
  if (requirementIds.length === 0) return 0;
  const [row] = await unwrap(scope)
    .select({ n: sql<number>`count(*)::int` })
    .from(documentRequirements)
    .where(
      tenantWhere(
        scope,
        documentRequirements.tenantId,
        inArray(documentRequirements.id, requirementIds),
        eq(documentRequirements.status, 'missing'),
      ),
    );
  return row?.n ?? 0;
}
