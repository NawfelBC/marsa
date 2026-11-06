import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { inTransaction, tenantWhere, unwrap, type TenantDb } from '../scope';
import { nextSequenceValue } from '../sequences';
import type { RateResponseSource } from '@marsa/core/enums';
import { MANUAL_REPLY_PREFIX } from './manual-request';
import { importConnection } from './rate-memory';
import {
  approvals,
  contacts,
  files,
  mailboxes,
  messages,
  organizations,
  quotes,
  rateRequestRecipients,
  rateRequests,
  rateResponses,
} from '../schema';

// The Procurement Officer's requests to partners (02 §3.7): one request per lane with its recipients, the
// parsed replies, and the partners' history that ranks them next time. The reference `RR-<n>` travels in
// the subject so replies find their request (D28).

const RR_SEQUENCE_START = 1001;

export async function createRateRequest(
  scope: TenantDb,
  input: {
    quoteId: string | null;
    lane: Record<string, unknown>;
    cargo: Record<string, unknown>;
    deadlineAt: Date;
    partnerIds: string[];
    /** Why each was picked (B251), shown on the approval and the quote. */
    reasons?: Record<string, string>;
    /** The leg plan (B260) and the leg each supplier is asked for. */
    legs?: Record<string, unknown>;
    legOf?: Record<string, string>;
    /** The contact each supplier is asked through and how it was picked (B271); `needs_pick` is not asked. */
    contactOf?: Record<string, string | null>;
    routingOf?: Record<string, Record<string, unknown>>;
    needsPick?: string[];
    now: Date;
  },
): Promise<{ id: string; ref: string }> {
  const ref = `RR-${await nextSequenceValue(scope, 'rate_request', RR_SEQUENCE_START)}`;
  const [row] = await unwrap(scope)
    .insert(rateRequests)
    .values({
      tenantId: scope.tenantId,
      ref,
      quoteId: input.quoteId,
      lane: input.lane,
      cargo: input.cargo,
      deadlineAt: input.deadlineAt,
      legs: input.legs ?? null,
      status: 'drafted',
      createdAt: input.now,
      updatedAt: input.now,
    })
    .returning({ id: rateRequests.id });
  if (input.partnerIds.length) {
    await unwrap(scope)
      .insert(rateRequestRecipients)
      .values(
        input.partnerIds.map((partnerId) => ({
          tenantId: scope.tenantId,
          rateRequestId: row!.id,
          partnerId,
          reason: input.reasons?.[partnerId] ?? null,
          leg: input.legOf?.[partnerId] ?? 'main',
          contactId: input.contactOf?.[partnerId] ?? null,
          routing: input.routingOf?.[partnerId] ?? null,
          status: input.needsPick?.includes(partnerId) ? ('needs_pick' as const) : ('pending' as const),
        })),
      );
  }
  return { id: row!.id, ref };
}

/** Another run opened a request for the quote first (`rate_requests_open_quote_uq`). */
export function openRequestTaken(e: unknown): boolean {
  const err = e as {
    code?: unknown;
    constraint?: unknown;
    cause?: { code?: unknown; constraint?: unknown };
  } | null;
  const c = err?.cause ?? err;
  return c?.code === '23505' && c.constraint === 'rate_requests_open_quote_uq';
}

/** The open request for a quote (one at a time). */
export async function requestForQuote(scope: TenantDb, quoteId: string) {
  const [row] = await unwrap(scope)
    .select()
    .from(rateRequests)
    .where(tenantWhere(scope, rateRequests.tenantId, eq(rateRequests.quoteId, quoteId)))
    .orderBy(desc(rateRequests.createdAt))
    .limit(1);
  return row ?? null;
}

/** A request by its reference ("RR-1042"), with its recipients. */
export async function requestByRef(scope: TenantDb, ref: string) {
  const [request] = await unwrap(scope)
    .select()
    .from(rateRequests)
    .where(tenantWhere(scope, rateRequests.tenantId, eq(rateRequests.ref, ref.toUpperCase())))
    .limit(1);
  if (!request) return null;
  const recipients = await unwrap(scope)
    .select({
      partnerId: rateRequestRecipients.partnerId,
      status: rateRequestRecipients.status,
      chasedAt: rateRequestRecipients.chasedAt,
      reason: rateRequestRecipients.reason,
      leg: rateRequestRecipients.leg,
      repliedAt: rateRequestRecipients.repliedAt,
      flaggedAt: rateRequestRecipients.flaggedAt,
      contactId: rateRequestRecipients.contactId,
      routing: rateRequestRecipients.routing,
      contactName: contacts.name,
      contactEmail: contacts.email,
      name: organizations.name,
      emails: organizations.emails,
      emailDomains: organizations.emailDomains,
      preferredLanguage: organizations.preferredLanguage,
    })
    .from(rateRequestRecipients)
    .innerJoin(
      organizations,
      and(
        eq(organizations.id, rateRequestRecipients.partnerId),
        eq(organizations.tenantId, rateRequestRecipients.tenantId),
      ),
    )
    .leftJoin(
      contacts,
      and(
        eq(contacts.id, rateRequestRecipients.contactId),
        eq(contacts.tenantId, rateRequestRecipients.tenantId),
      ),
    )
    .where(
      tenantWhere(scope, rateRequestRecipients.tenantId, eq(rateRequestRecipients.rateRequestId, request.id)),
    )
    .orderBy(asc(organizations.name));
  return { ...request, recipients };
}

/**
 * A partner's parsed reply: stored (the latest wins, history kept, 02 §3.7 edge cases), the recipient
 * marked replied or declined, and the request partly or fully answered.
 */
export async function recordResponse(
  scope: TenantDb,
  input: {
    rateRequestId: string;
    partnerId: string;
    messageId: string | null;
    declined: boolean;
    priceLines: Array<Record<string, unknown>>;
    totalMinor: number | null;
    currency: string | null;
    validUntil: string | null;
    transitDays: number | null;
    conditions: string | null;
    confidence: number | null;
    /** The normalised offer (B252); null for a decline. */
    offer?: Record<string, unknown> | null;
    source?: RateResponseSource;
    late?: boolean;
    leg?: string;
    /** The supplier's contact who sent it, when their address is on file (B271). */
    contactId?: string | null;
    now: Date;
  },
): Promise<{
  responseId: string | null;
  replied: number;
  recipients: number;
  freightReplied: number;
  freightRecipients: number;
  already: boolean;
}> {
  let responseId: string | null = null;
  // The same message read twice (a retried job) is stored once.
  const [already] = input.messageId
    ? await unwrap(scope)
        .select({ id: rateResponses.id })
        .from(rateResponses)
        .where(tenantWhere(scope, rateResponses.tenantId, eq(rateResponses.messageId, input.messageId)))
        .limit(1)
    : [];
  if (already) responseId = already.id;
  else if (!input.declined) {
    const [row] = await unwrap(scope)
      .insert(rateResponses)
      .values({
        tenantId: scope.tenantId,
        rateRequestId: input.rateRequestId,
        partnerId: input.partnerId,
        messageId: input.messageId,
        priceLines: input.priceLines,
        totalMinor: input.totalMinor,
        currency: input.currency,
        validUntil: input.validUntil,
        transitDays: input.transitDays,
        conditions: input.conditions,
        confidence: input.confidence,
        offer: input.offer ?? null,
        source: input.source ?? 'email',
        late: input.late ?? false,
        leg: input.leg ?? 'main',
        contactId: input.contactId ?? null,
        createdAt: input.now,
      })
      .returning({ id: rateResponses.id });
    responseId = row!.id;
  }
  await unwrap(scope)
    .update(rateRequestRecipients)
    .set({
      status: input.declined ? 'declined' : 'replied',
      repliedAt: sql`coalesce(${rateRequestRecipients.repliedAt}, ${input.now})`,
    })
    .where(
      tenantWhere(
        scope,
        rateRequestRecipients.tenantId,
        eq(rateRequestRecipients.rateRequestId, input.rateRequestId),
        eq(rateRequestRecipients.partnerId, input.partnerId),
      ),
    );
  const counts = await recipientCounts(scope, input.rateRequestId);
  await unwrap(scope)
    .update(rateRequests)
    .set({ status: counts.pending === 0 ? 'answered' : 'partially_answered', updatedAt: input.now })
    .where(
      tenantWhere(
        scope,
        rateRequests.tenantId,
        eq(rateRequests.id, input.rateRequestId),
        inArray(rateRequests.status, ['sent', 'partially_answered']),
      ),
    );
  return {
    responseId,
    replied: counts.replied,
    recipients: counts.total,
    freightReplied: counts.freightReplied,
    freightRecipients: counts.freightTotal,
    already: Boolean(already),
  };
}

async function recipientCounts(scope: TenantDb, rateRequestId: string) {
  const all = await unwrap(scope)
    .select({ status: rateRequestRecipients.status, leg: rateRequestRecipients.leg })
    .from(rateRequestRecipients)
    .where(
      tenantWhere(
        scope,
        rateRequestRecipients.tenantId,
        eq(rateRequestRecipients.rateRequestId, rateRequestId),
      ),
    );
  // The freight leg's suppliers decide when there are enough offers to price (B260); a trucker's reply
  // is not a second freight quote. A supplier waiting for a person to pick a contact was not asked (B271).
  const asked = all.filter((r) => r.status !== 'needs_pick');
  const freight = asked.filter((r) => r.leg === 'main' || r.leg === 'bundle');
  const rows = asked;
  return {
    total: rows.length,
    replied: rows.filter((r) => r.status === 'replied').length,
    pending: rows.filter((r) => r.status === 'pending').length,
    freightTotal: freight.length,
    freightReplied: freight.filter((r) => r.status === 'replied').length,
  };
}

/** Every reply to a request, oldest first, with the partner's name. */
export async function responsesOf(scope: TenantDb, rateRequestId: string) {
  const rows = await unwrap(scope)
    .select({
      id: rateResponses.id,
      partnerId: rateResponses.partnerId,
      partnerName: organizations.name,
      priceLines: rateResponses.priceLines,
      totalMinor: rateResponses.totalMinor,
      currency: rateResponses.currency,
      validUntil: rateResponses.validUntil,
      transitDays: rateResponses.transitDays,
      isBest: rateResponses.isBest,
      offer: rateResponses.offer,
      source: rateResponses.source,
      allInMinor: rateResponses.allInMinor,
      flags: rateResponses.flags,
      late: rateResponses.late,
      leg: rateResponses.leg,
      messageId: rateResponses.messageId,
      conditions: rateResponses.conditions,
      createdAt: rateResponses.createdAt,
    })
    .from(rateResponses)
    .innerJoin(
      organizations,
      and(eq(organizations.id, rateResponses.partnerId), eq(organizations.tenantId, rateResponses.tenantId)),
    )
    .where(tenantWhere(scope, rateResponses.tenantId, eq(rateResponses.rateRequestId, rateRequestId)))
    .orderBy(asc(rateResponses.createdAt));
  return rows.map((r) => ({
    ...r,
    totalMinor: r.totalMinor === null ? null : Number(r.totalMinor),
    allInMinor: r.allInMinor === null ? null : Number(r.allInMinor),
  }));
}

/** The comparison's winner (02 §3.7 step 6), marked so the screens show it. */
export async function markBest(
  scope: TenantDb,
  rateRequestId: string,
  responseId: string | null,
): Promise<void> {
  await unwrap(scope)
    .update(rateResponses)
    .set({ isBest: sql`${rateResponses.id} = ${responseId}` })
    .where(tenantWhere(scope, rateResponses.tenantId, eq(rateResponses.rateRequestId, rateRequestId)));
}

/** Partners with their history (02 §3.7 step 1): how often they answered and their share of answers. */
export async function partnerCandidates(scope: TenantDb) {
  const partners = await unwrap(scope)
    .select({
      id: organizations.id,
      name: organizations.name,
      country: organizations.country,
      tags: organizations.tags,
      emails: organizations.emails,
      preferredLanguage: organizations.preferredLanguage,
    })
    .from(organizations)
    .where(
      tenantWhere(
        scope,
        organizations.tenantId,
        eq(organizations.kind, 'partner_agent'),
        sql`${organizations.archivedAt} is null`,
      ),
    )
    .orderBy(asc(organizations.name));
  const history = await unwrap(scope)
    .select({
      partnerId: rateRequestRecipients.partnerId,
      asked: sql<number>`count(*)::int`,
      answered: sql<number>`count(*) filter (where ${rateRequestRecipients.status} = 'replied')::int`,
    })
    .from(rateRequestRecipients)
    .where(tenantWhere(scope, rateRequestRecipients.tenantId, isNotNull(rateRequestRecipients.partnerId)))
    .groupBy(rateRequestRecipients.partnerId);
  return partners.map((p) => {
    const h = history.find((x) => x.partnerId === p.id);
    return { ...p, responseRate: h && h.asked > 0 ? h.answered / h.asked : null };
  });
}

/** Requests waiting for replies whose deadline has passed (`rates.deadline_check`). */
export async function pastDeadline(scope: TenantDb, now: Date) {
  return unwrap(scope)
    .select({
      id: rateRequests.id,
      ref: rateRequests.ref,
      quoteId: rateRequests.quoteId,
      deadlineAt: rateRequests.deadlineAt,
    })
    .from(rateRequests)
    .where(
      tenantWhere(
        scope,
        rateRequests.tenantId,
        inArray(rateRequests.status, ['sent', 'partially_answered']),
        sql`${rateRequests.deadlineAt} <= ${now}`,
      ),
    );
}

/** Moves a request's deadline (extended once when nobody answered, 02 §3.7 step 7) or closes it. */
export async function updateRequest(
  scope: TenantDb,
  id: string,
  input: { deadlineAt?: Date; status?: 'closed'; lane?: Record<string, unknown>; now: Date },
): Promise<void> {
  await unwrap(scope)
    .update(rateRequests)
    .set({
      ...(input.deadlineAt ? { deadlineAt: input.deadlineAt } : {}),
      ...(input.status ? { status: input.status } : {}),
      ...(input.lane ? { lane: input.lane } : {}),
      updatedAt: input.now,
    })
    .where(tenantWhere(scope, rateRequests.tenantId, eq(rateRequests.id, id)));
}

/**
 * Whether a drafted request still has its approval in play (pending, approved or sent). A request whose
 * approval was never made (a run that failed half-way) or was turned down can be drafted again.
 */
export async function hasLiveApproval(scope: TenantDb, rateRequestId: string): Promise<boolean> {
  const [row] = await unwrap(scope)
    .select({ id: approvals.id })
    .from(approvals)
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        eq(approvals.subjectType, 'rate_request'),
        eq(approvals.subjectId, rateRequestId),
        inArray(approvals.status, ['pending', 'approved', 'executing', 'executed', 'copied']),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/**
 * Suppliers still silent on a request that is out and not closed (B253), whatever its deadline: each is
 * followed up once, then flagged to a person once. `now` is kept for callers; timing is code's.
 */
export async function awaitingReplies(scope: TenantDb, _now: Date) {
  const rows = await unwrap(scope)
    .select({
      id: rateRequests.id,
      ref: rateRequests.ref,
      quoteId: rateRequests.quoteId,
      lane: rateRequests.lane,
      deadlineAt: rateRequests.deadlineAt,
      partnerId: rateRequestRecipients.partnerId,
      partnerName: organizations.name,
      emails: organizations.emails,
      preferredLanguage: organizations.preferredLanguage,
      chasedAt: rateRequestRecipients.chasedAt,
      /** Who the request went to (B271): the follow-up goes to them. */
      routing: rateRequestRecipients.routing,
    })
    .from(rateRequests)
    .innerJoin(
      rateRequestRecipients,
      and(
        eq(rateRequestRecipients.rateRequestId, rateRequests.id),
        eq(rateRequestRecipients.tenantId, rateRequests.tenantId),
      ),
    )
    .innerJoin(
      organizations,
      and(
        eq(organizations.id, rateRequestRecipients.partnerId),
        eq(organizations.tenantId, rateRequests.tenantId),
      ),
    )
    .where(
      tenantWhere(
        scope,
        rateRequests.tenantId,
        // A closed request still follows up its silent suppliers until its quote is settled (the crew
        // checks): their late price is kept and may beat the one quoted (B256).
        inArray(rateRequests.status, ['sent', 'partially_answered', 'closed']),
        sql`${rateRequests.lane} ? 'sentAt'`,
        eq(rateRequestRecipients.status, 'pending'),
        isNull(rateRequestRecipients.flaggedAt),
      ),
    );
  return rows;
}

/** Partners chased once (02 §3.7 step 4): never chased again for this request. */
export async function markChased(scope: TenantDb, rateRequestId: string, partnerIds: string[], now: Date) {
  if (partnerIds.length === 0) return;
  await unwrap(scope)
    .update(rateRequestRecipients)
    .set({ chasedAt: now })
    .where(
      tenantWhere(
        scope,
        rateRequestRecipients.tenantId,
        eq(rateRequestRecipients.rateRequestId, rateRequestId),
        inArray(rateRequestRecipients.partnerId, partnerIds),
      ),
    );
}

/** Still silent after the follow-up (B253): a person was told, and the supplier counts as "no reply". */
export async function markFlagged(scope: TenantDb, rateRequestId: string, partnerIds: string[], now: Date) {
  if (partnerIds.length === 0) return;
  await unwrap(scope)
    .update(rateRequestRecipients)
    .set({ flaggedAt: now, status: 'no_reply' })
    .where(
      tenantWhere(
        scope,
        rateRequestRecipients.tenantId,
        eq(rateRequestRecipients.rateRequestId, rateRequestId),
        inArray(rateRequestRecipients.partnerId, partnerIds),
        eq(rateRequestRecipients.status, 'pending'),
      ),
    );
}

/** Code's recommendation over the offers so far, and the totals and flags of each (B252). */
export async function saveComparison(
  scope: TenantDb,
  rateRequestId: string,
  input: {
    recommendation: NonNullable<(typeof rateRequests.$inferSelect)['recommendation']>;
    rows: Array<{ responseId: string; allInMinor: number | null; flags: Array<Record<string, unknown>> }>;
  },
): Promise<void> {
  for (const r of input.rows) {
    await unwrap(scope)
      .update(rateResponses)
      .set({ allInMinor: r.allInMinor, flags: r.flags })
      .where(
        tenantWhere(
          scope,
          rateResponses.tenantId,
          eq(rateResponses.id, r.responseId),
          eq(rateResponses.rateRequestId, rateRequestId),
        ),
      );
  }
  await unwrap(scope)
    .update(rateRequests)
    .set({ recommendation: input.recommendation })
    .where(tenantWhere(scope, rateRequests.tenantId, eq(rateRequests.id, rateRequestId)));
}

/**
 * A person picks an offer to quote from (B252): the freight leg's pick is `chosen_response_id`, another
 * leg's is kept in the plan's `chosen` (B260). Null goes back to the recommendation of the freight leg.
 */
export async function chooseResponse(
  scope: TenantDb,
  rateRequestId: string,
  responseId: string | null,
  now: Date,
): Promise<boolean> {
  let leg = 'main';
  if (responseId) {
    const [own] = await unwrap(scope)
      .select({ id: rateResponses.id, leg: rateResponses.leg })
      .from(rateResponses)
      .where(
        tenantWhere(
          scope,
          rateResponses.tenantId,
          eq(rateResponses.id, responseId),
          eq(rateResponses.rateRequestId, rateRequestId),
        ),
      )
      .limit(1);
    if (!own) return false;
    leg = own.leg;
  }
  const freight = leg === 'main' || leg === 'bundle';
  const done = await unwrap(scope)
    .update(rateRequests)
    .set(
      freight
        ? { chosenResponseId: responseId, updatedAt: now }
        : {
            legs: sql`coalesce(${rateRequests.legs}, '{}'::jsonb) || jsonb_build_object('chosen',
              coalesce(${rateRequests.legs}->'chosen', '{}'::jsonb) || jsonb_build_object(${leg}::text, ${responseId}::text))`,
            updatedAt: now,
          },
    )
    .where(tenantWhere(scope, rateRequests.tenantId, eq(rateRequests.id, rateRequestId)))
    .returning({ id: rateRequests.id });
  return done.length > 0;
}

/** "Better rate arrived" on a quote (B256), or cleared with null. */
export async function setBetterRate(scope: TenantDb, quoteId: string, responseId: string | null) {
  await unwrap(scope)
    .update(quotes)
    .set({ betterRateResponseId: responseId })
    .where(tenantWhere(scope, quotes.tenantId, eq(quotes.id, quoteId)));
}

/** The start of the last email the company wrote to a supplier, to match its tone (B252). */
export async function styleSampleFor(scope: TenantDb, emails: string[]): Promise<string | null> {
  if (emails.length === 0) return null;
  const lower = emails.map((e) => e.toLowerCase());
  const [row] = await unwrap(scope)
    .select({ body: messages.bodyText })
    .from(messages)
    .where(
      tenantWhere(
        scope,
        messages.tenantId,
        eq(messages.direction, 'outbound'),
        // "Rates Desk <rates@x.com>" and "rates@x.com" both match.
        sql`exists (select 1 from unnest(${messages.to}) a,
          unnest(array[${sql.join(
            lower.map((e) => sql`${e}`),
            sql`, `,
          )}]::text[]) e
          where lower(a) = e or lower(a) like '%<' || e || '>')`,
      ),
    )
    .orderBy(desc(sql`coalesce(${messages.sentAt}, ${messages.receivedAt}, ${messages.createdAt})`))
    .limit(1);
  const body = row?.body?.trim();
  return body ? body.slice(0, 600) : null;
}

/**
 * Who can be asked for a price (B251): the partner list (Settings › Partners), plus any carrier or
 * supplier that has sent the company a price (rate memory) and has an email. With each: the lanes they
 * quoted (replies and rate memory), how often they answered, how fast, and how often they were cheapest.
 */
export async function supplierCandidates(scope: TenantDb) {
  const db = unwrap(scope);
  const t = scope.tenantId;
  const orgs = await db.execute<{
    id: string;
    name: string;
    kind: string;
    country: string | null;
    tags: string[];
    emails: string[];
    email_domains: string[];
    preferred_language: string | null;
    contacts_per_leg: number | null;
  }>(sql`
    select o.id, o.name, o.kind, o.country, o.tags, o.emails, o.email_domains, o.preferred_language,
      case when jsonb_typeof(o.flags->'contactsPerLeg') = 'number' then (o.flags->>'contactsPerLeg')::numeric::int end as contacts_per_leg
    from organizations o
    where o.tenant_id = ${t} and o.archived_at is null
      and (o.kind = 'partner_agent'
        or (o.kind in ('carrier', 'supplier') and exists (
          select 1 from rate_observations r
          where r.tenant_id = ${t} and r.kind = 'bought' and r.organization_id = o.id)))
    order by o.name`);
  const lanes = await db.execute<{
    org: string;
    mode: string;
    origin: string | null;
    destination: string | null;
    n: number;
  }>(sql`
    select org, mode, origin, destination, count(*)::int as n from (
      select rr.partner_id as org, q.lane->>'mode' as mode, q.lane->>'originCode' as origin,
        q.lane->>'destinationCode' as destination
      from rate_responses rr join rate_requests q on q.id = rr.rate_request_id and q.tenant_id = rr.tenant_id
      where rr.tenant_id = ${t}
      union all
      select organization_id, mode, origin_code, destination_code from rate_observations
      where tenant_id = ${t} and kind = 'bought' and organization_id is not null and status <> 'dismissed'
    ) x where mode is not null group by org, mode, origin, destination`);
  const stats = await db.execute<{
    org: string;
    asked: number;
    answered: number;
    median_hours: number | null;
  }>(sql`
    select c.partner_id as org,
      count(*)::int as asked,
      count(*) filter (where c.status in ('replied', 'declined'))::int as answered,
      percentile_cont(0.5) within group (order by extract(epoch from c.replied_at - (q.lane->>'sentAt')::timestamptz) / 3600)
        filter (where c.replied_at is not null and q.lane ? 'sentAt') as median_hours
    from rate_request_recipients c
    join rate_requests q on q.id = c.rate_request_id and q.tenant_id = c.tenant_id
    where c.tenant_id = ${t}
      and (q.lane ? 'sentAt' or q.status in ('sent', 'partially_answered', 'answered'))
    group by c.partner_id`);
  const cheap = await db.execute<{ org: string; compared: number; cheapest: number; chosen: number }>(sql`
    with latest as (
      -- A supplier who revised counts once, with their last offer; a trucker is compared with truckers.
      select distinct on (rr.rate_request_id, rr.leg, rr.partner_id)
        rr.id, rr.partner_id, rr.rate_request_id, rr.leg, rr.all_in_minor, rr.is_best
      from rate_responses rr where rr.tenant_id = ${t} and rr.all_in_minor is not null
      order by rr.rate_request_id, rr.leg, rr.partner_id, rr.created_at desc, rr.id desc),
    priced as (
      select l.*,
        min(l.all_in_minor) over (partition by l.rate_request_id, l.leg) as low,
        count(*) over (partition by l.rate_request_id, l.leg) as offers
      from latest l)
    select p.partner_id as org,
      count(*) filter (where p.offers >= 2)::int as compared,
      count(*) filter (where p.offers >= 2 and p.all_in_minor = p.low)::int as cheapest,
      count(*) filter (where case when p.leg in ('main', 'bundle')
        then q.chosen_response_id = p.id or (q.chosen_response_id is null and p.is_best)
        else coalesce(q.legs->'chosen'->>p.leg, q.recommendation->'legs'->p.leg->>'responseId') = p.id::text
        end)::int as chosen
    from priced p join rate_requests q on q.id = p.rate_request_id and q.tenant_id = ${t}
    group by p.partner_id`);
  return orgs.rows.map((o) => {
    const st = stats.rows.find((x) => x.org === o.id);
    const ch = cheap.rows.find((x) => x.org === o.id);
    return {
      id: o.id,
      name: o.name,
      kind: o.kind,
      country: o.country,
      tags: o.tags ?? [],
      emails: o.emails ?? [],
      emailDomains: o.email_domains ?? [],
      preferredLanguage: o.preferred_language,
      contactsPerLeg: Math.max(1, Math.min(5, o.contacts_per_leg ?? 1)),
      lanes: lanes.rows
        .filter((l) => l.org === o.id)
        .map((l) => ({ mode: l.mode, originCode: l.origin, destinationCode: l.destination, count: l.n })),
      asked: st?.asked ?? 0,
      answered: st?.answered ?? 0,
      medianReplyHours:
        st?.median_hours === null || st?.median_hours === undefined ? null : Number(st.median_hours),
      compared: ch?.compared ?? 0,
      cheapest: ch?.cheapest ?? 0,
      chosen: ch?.chosen ?? 0,
    };
  });
}

/**
 * A person adds a supplier to a batch still waiting for approval (B251): their drafted request joins the
 * approval (as drafted, so the edit check still holds) and they become a recipient. Refused once the
 * approval is decided, or for a supplier already in it.
 */
export async function addToPendingBatch(
  scope: TenantDb,
  input: {
    approvalId: string;
    rateRequestId: string;
    partnerId: string;
    reason: string | null;
    leg?: string;
    contactId?: string | null;
    routing?: Record<string, unknown> | null;
    request: Record<string, unknown>;
    now: Date;
  },
): Promise<boolean> {
  return inTransaction(scope, async (tx) => {
    const [row] = await unwrap(tx)
      .select({ id: approvals.id, payload: approvals.payload })
      .from(approvals)
      .where(
        tenantWhere(
          tx,
          approvals.tenantId,
          eq(approvals.id, input.approvalId),
          eq(approvals.status, 'pending'),
          eq(approvals.kind, 'send_rate_requests'),
          eq(approvals.subjectId, input.rateRequestId),
        ),
      )
      .for('update')
      .limit(1);
    if (!row) return false;
    const requests = (row.payload as { requests?: Array<{ partnerOrganizationId?: string }> }).requests ?? [];
    if (requests.some((r) => r.partnerOrganizationId === input.partnerId)) return false;
    // Already on the request, e.g. waiting for a person to pick its contact (B271): picked there instead.
    const [onRequest] = await unwrap(tx)
      .select({ id: rateRequestRecipients.id })
      .from(rateRequestRecipients)
      .where(
        tenantWhere(
          tx,
          rateRequestRecipients.tenantId,
          eq(rateRequestRecipients.rateRequestId, input.rateRequestId),
          eq(rateRequestRecipients.partnerId, input.partnerId),
        ),
      )
      .limit(1);
    if (onRequest) return false;
    const add = JSON.stringify([input.request]);
    await unwrap(tx)
      .update(approvals)
      .set({
        payload: sql`jsonb_set(${approvals.payload}, '{requests}', (${approvals.payload}->'requests') || ${add}::jsonb)`,
        originalPayload: sql`jsonb_set(${approvals.originalPayload}, '{requests}', (${approvals.originalPayload}->'requests') || ${add}::jsonb)`,
        updatedAt: input.now,
      })
      .where(tenantWhere(tx, approvals.tenantId, eq(approvals.id, input.approvalId)));
    await unwrap(tx)
      .insert(rateRequestRecipients)
      .values({
        tenantId: scope.tenantId,
        rateRequestId: input.rateRequestId,
        partnerId: input.partnerId,
        reason: input.reason,
        leg: input.leg ?? 'main',
        contactId: input.contactId ?? null,
        routing: input.routing ?? null,
      })
      .onConflictDoNothing();
    return true;
  });
}

/**
 * A person changes who at a supplier gets the request, or picks one for a supplier no contact fitted
 * (B271), while the batch waits for approval: that supplier's drafted request replaces theirs in the
 * approval (or joins it) and the recipient takes the contact. Refused once the approval is decided, or
 * for a supplier not in this request.
 */
export async function setRecipientContact(
  scope: TenantDb,
  input: {
    approvalId: string;
    rateRequestId: string;
    partnerId: string;
    contactId: string;
    routing: Record<string, unknown>;
    request: { partnerOrganizationId: string; message: Record<string, unknown> };
    now: Date;
  },
): Promise<boolean> {
  return inTransaction(scope, async (tx) => {
    const [row] = await unwrap(tx)
      .select({ id: approvals.id, payload: approvals.payload, originalPayload: approvals.originalPayload })
      .from(approvals)
      .where(
        tenantWhere(
          tx,
          approvals.tenantId,
          eq(approvals.id, input.approvalId),
          eq(approvals.status, 'pending'),
          eq(approvals.kind, 'send_rate_requests'),
          eq(approvals.subjectId, input.rateRequestId),
        ),
      )
      .for('update')
      .limit(1);
    if (!row) return false;
    const [recipient] = await unwrap(tx)
      .select({ id: rateRequestRecipients.id })
      .from(rateRequestRecipients)
      .where(
        tenantWhere(
          tx,
          rateRequestRecipients.tenantId,
          eq(rateRequestRecipients.rateRequestId, input.rateRequestId),
          eq(rateRequestRecipients.partnerId, input.partnerId),
        ),
      )
      .limit(1);
    if (!recipient) return false;
    const swap = (payload: Record<string, unknown> | null) => {
      const requests = Array.isArray(payload?.requests)
        ? (payload.requests as Array<{ partnerOrganizationId?: string }>)
        : [];
      const kept = requests.filter((r) => r.partnerOrganizationId !== input.partnerId);
      // In the batch's order: the changed supplier where it was, a picked one at the end.
      const at = requests.findIndex((r) => r.partnerOrganizationId === input.partnerId);
      const next = [...kept];
      next.splice(at < 0 ? next.length : at, 0, input.request);
      return { ...(payload ?? {}), requests: next };
    };
    await unwrap(tx)
      .update(approvals)
      .set({
        payload: swap(row.payload as Record<string, unknown>),
        originalPayload: swap(row.originalPayload as Record<string, unknown> | null),
        updatedAt: input.now,
      })
      .where(tenantWhere(tx, approvals.tenantId, eq(approvals.id, input.approvalId)));
    await unwrap(tx)
      .update(rateRequestRecipients)
      .set({ contactId: input.contactId, routing: input.routing, status: 'pending' })
      .where(tenantWhere(tx, rateRequestRecipients.tenantId, eq(rateRequestRecipients.id, recipient.id)));
    return true;
  });
}

/** A request by id, with its quote, lane and cargo. */
export async function requestByIdWithQuote(scope: TenantDb, id: string) {
  const [row] = await unwrap(scope)
    .select()
    .from(rateRequests)
    .where(tenantWhere(scope, rateRequests.tenantId, eq(rateRequests.id, id)))
    .limit(1);
  return row ?? null;
}

/**
 * "Add reply" (B252): a supplier's answer that came another way (text pasted from WhatsApp, a
 * screenshot) stored as their inbound message, already sorted as a rate reply, so the reply has a source
 * like any email. A screenshot's file joins the message. Never reaches the Operations Coordinator.
 */
export async function createManualReply(
  scope: TenantDb,
  input: {
    rateRequestId: string;
    partnerId: string;
    /** One per form submit: a double-click stores one reply. */
    requestKey: string;
    text: string;
    fileId: string | null;
    via: 'whatsapp' | 'email';
    now: Date;
    addedBy: string | null;
  },
): Promise<{ messageId: string; created: boolean } | null> {
  return inTransaction(scope, async (tx) => {
    const db = unwrap(tx);
    const [request] = await db
      .select({ ref: rateRequests.ref })
      .from(rateRequests)
      .where(tenantWhere(tx, rateRequests.tenantId, eq(rateRequests.id, input.rateRequestId)))
      .limit(1);
    const [recipient] = await db
      .select({ name: organizations.name, emails: organizations.emails, contactEmail: contacts.email })
      .from(rateRequestRecipients)
      .innerJoin(
        organizations,
        and(
          eq(organizations.id, rateRequestRecipients.partnerId),
          eq(organizations.tenantId, rateRequestRecipients.tenantId),
        ),
      )
      .leftJoin(
        contacts,
        and(
          eq(contacts.id, rateRequestRecipients.contactId),
          eq(contacts.tenantId, rateRequestRecipients.tenantId),
        ),
      )
      .where(
        tenantWhere(
          tx,
          rateRequestRecipients.tenantId,
          eq(rateRequestRecipients.rateRequestId, input.rateRequestId),
          eq(rateRequestRecipients.partnerId, input.partnerId),
        ),
      )
      .limit(1);
    if (!request || !recipient) return null;
    const [box] = await db
      .select({ id: mailboxes.id, connectionId: mailboxes.connectionId })
      .from(mailboxes)
      .where(tenantWhere(tx, mailboxes.tenantId, eq(mailboxes.isActive, true)))
      .orderBy(asc(mailboxes.createdAt))
      .limit(1);
    const connectionId = box?.connectionId ?? (await importConnection(tx));
    const externalId = `${MANUAL_REPLY_PREFIX}${input.requestKey}`;
    const [row] = await db
      .insert(messages)
      .values({
        tenantId: tx.tenantId,
        channel: input.via,
        direction: 'inbound',
        mailboxId: box?.id ?? null,
        connectionId,
        externalId,
        fromName: recipient.name,
        // From the contact the request went to (B271): their reply counts for them.
        fromAddress: recipient.contactEmail ?? recipient.emails[0] ?? null,
        subject: `[${request.ref}] Reply added by hand`,
        bodyText: input.text,
        receivedAt: input.now,
        classification: 'rate_reply',
        classificationConfidence: 1,
        organizationId: input.partnerId,
        linkMethod: 'manual',
        status: 'processed',
        headers: { 'x-marsa-added-by': input.addedBy ?? 'a person' },
        createdAt: input.now,
      })
      .onConflictDoNothing({ target: [messages.tenantId, messages.connectionId, messages.externalId] })
      .returning({ id: messages.id });
    if (!row) {
      const [first] = await db
        .select({ id: messages.id })
        .from(messages)
        .where(
          tenantWhere(
            tx,
            messages.tenantId,
            eq(messages.connectionId, connectionId),
            eq(messages.externalId, externalId),
          ),
        );
      return first ? { messageId: first.id, created: false } : null;
    }
    if (input.fileId)
      await db
        .update(files)
        .set({ messageId: row.id })
        .where(tenantWhere(tx, files.tenantId, eq(files.id, input.fileId), isNull(files.messageId)));
    return { messageId: row.id, created: true };
  });
}
