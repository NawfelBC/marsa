import type { AdvisorySource, AdvisoryStatus } from '@marsa/core/enums';
import { and, desc, eq, inArray, isNotNull, notInArray, sql } from 'drizzle-orm';
import { localDateString } from '@marsa/core/time';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import { advisories, organizations, quotes, rateRequests, rateResponses, shipments } from '../schema';

// Disruption Watch (M16): carrier advisories as read, and what they may affect: the company's sent
// quotes still valid, its shipments not yet delivered and its supplier offers on open requests. Matching
// itself is code in core (`matchAdvisory`).

export async function createAdvisory(
  scope: TenantDb,
  input: {
    source: AdvisorySource;
    messageId?: string | null;
    /** One per form submit: a double-click adds one advisory. */
    requestKey?: string | null;
    fileId?: string | null;
    pastedText?: string | null;
    now: Date;
  },
): Promise<{ id: string; created: boolean }> {
  // One advisory per email or form submit: a retried job, a re-delivered webhook or a double-click finds
  // the first (`advisories_message_uq`, `advisories_request_key_uq`).
  const find = async () => {
    const key = input.messageId
      ? eq(advisories.messageId, input.messageId)
      : input.requestKey
        ? eq(advisories.requestKey, input.requestKey)
        : null;
    if (!key) return null;
    const [found] = await unwrap(scope)
      .select({ id: advisories.id })
      .from(advisories)
      .where(tenantWhere(scope, advisories.tenantId, key))
      .limit(1);
    return found ?? null;
  };
  const before = await find();
  if (before) return { id: before.id, created: false };
  const [row] = await unwrap(scope)
    .insert(advisories)
    .values({
      tenantId: scope.tenantId,
      source: input.source,
      messageId: input.messageId ?? null,
      requestKey: input.requestKey ?? null,
      fileId: input.fileId ?? null,
      pastedText: input.pastedText ?? null,
      createdAt: input.now,
      updatedAt: input.now,
    })
    .onConflictDoNothing()
    .returning({ id: advisories.id });
  if (row) return { id: row.id, created: true };
  const raced = await find();
  return { id: raced!.id, created: false };
}

export async function saveReading(
  scope: TenantDb,
  id: string,
  input: {
    status: AdvisoryStatus;
    carrierName?: string | null;
    carrierOrgId?: string | null;
    title?: string | null;
    advisoryDate?: string | null;
    effectiveDate?: string | null;
    items?: Array<Record<string, unknown>>;
    error?: string | null;
    now: Date;
  },
): Promise<void> {
  await unwrap(scope)
    .update(advisories)
    .set({
      status: input.status,
      ...(input.carrierName !== undefined ? { carrierName: input.carrierName } : {}),
      ...(input.carrierOrgId !== undefined ? { carrierOrgId: input.carrierOrgId } : {}),
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.advisoryDate !== undefined ? { advisoryDate: input.advisoryDate } : {}),
      ...(input.effectiveDate !== undefined ? { effectiveDate: input.effectiveDate } : {}),
      ...(input.items !== undefined ? { items: input.items } : {}),
      ...(input.error !== undefined ? { error: input.error } : {}),
      updatedAt: input.now,
    })
    .where(tenantWhere(scope, advisories.tenantId, eq(advisories.id, id)));
}

export async function getAdvisory(scope: TenantDb, id: string) {
  const [row] = await unwrap(scope)
    .select()
    .from(advisories)
    .where(tenantWhere(scope, advisories.tenantId, eq(advisories.id, id)))
    .limit(1);
  return row ?? null;
}

/** The advisories read so far, newest first (the timeline). */
export async function listAdvisories(scope: TenantDb, limit = 50) {
  return unwrap(scope)
    .select()
    .from(advisories)
    .where(tenantWhere(scope, advisories.tenantId, notInArray(advisories.status, ['not_advisory'])))
    .orderBy(
      desc(sql`coalesce(${advisories.advisoryDate}::timestamptz, ${advisories.createdAt})`),
      desc(advisories.createdAt),
    )
    .limit(limit);
}

/** Drafting failed: the claim is released so the retried job (or the button) drafts it. */
export async function clearDrafted(scope: TenantDb, id: string): Promise<void> {
  await unwrap(scope)
    .update(advisories)
    .set({ draftedAt: null })
    .where(tenantWhere(scope, advisories.tenantId, eq(advisories.id, id)));
}

/**
 * Claims the drafting of notices and revised quotes (once per advisory, B264): one run at a time, so the
 * button and the automatic run never both draft. Returns false when already claimed.
 */
export async function markDrafted(scope: TenantDb, id: string, now: Date): Promise<boolean> {
  const rows = await unwrap(scope)
    .update(advisories)
    .set({ draftedAt: now, updatedAt: now })
    .where(
      tenantWhere(scope, advisories.tenantId, eq(advisories.id, id), sql`${advisories.draftedAt} is null`),
    )
    .returning({ id: advisories.id });
  return rows.length > 0;
}

/**
 * What an advisory may affect (B264): sent quotes valid on or after `today`, shipments not delivered,
 * closed or cancelled, and the latest supplier offers of requests not closed. Carrier and route are
 * matched by core.
 */
export async function matchSubjects(scope: TenantDb, input: { today: string; timeZone: string }) {
  const db = unwrap(scope);
  const qs = await db
    .select({
      id: quotes.id,
      number: quotes.number,
      status: quotes.status,
      customerId: quotes.customerId,
      customerName: organizations.name,
      options: quotes.options,
      originCode: quotes.originCode,
      destinationCode: quotes.destinationCode,
      cargo: quotes.cargo,
      validUntil: quotes.validUntil,
    })
    .from(quotes)
    .leftJoin(
      organizations,
      and(eq(organizations.id, quotes.customerId), eq(organizations.tenantId, quotes.tenantId)),
    )
    .where(
      tenantWhere(
        scope,
        quotes.tenantId,
        eq(quotes.status, 'sent'),
        sql`(${quotes.validUntil} is null or ${quotes.validUntil} >= ${input.today})`,
        // A quote whose revision went out is replaced by it: only the revision is the customer's offer.
        sql`not exists (select 1 from quotes r where r.tenant_id = ${quotes.tenantId}
          and r.parent_quote_id = ${quotes.id} and r.status in ('sent', 'won'))`,
      ),
    );
  const carriers = await db
    .select({ id: organizations.id, name: organizations.name })
    .from(organizations)
    .where(tenantWhere(scope, organizations.tenantId));
  const nameOf = new Map(carriers.map((c) => [c.id, c.name]));
  const customerOf = nameOf;
  const sh = await db
    .select({
      id: shipments.id,
      ref: shipments.ref,
      customerId: shipments.customerId,
      carrierId: shipments.carrierId,
      originCode: shipments.originCode,
      destinationCode: shipments.destinationCode,
      containers: shipments.containers,
      isHazardous: shipments.isHazardous,
      etd: shipments.etd,
      eta: shipments.eta,
      atd: shipments.atd,
    })
    .from(shipments)
    .where(
      tenantWhere(
        scope,
        shipments.tenantId,
        notInArray(shipments.stage, ['delivered', 'closed', 'cancelled', 'quoted']),
        isNotNull(shipments.carrierId),
      ),
    );
  const open = await db
    .select({
      id: rateRequests.id,
      ref: rateRequests.ref,
      lane: rateRequests.lane,
      cargo: rateRequests.cargo,
      quoteNumber: quotes.number,
    })
    .from(rateRequests)
    .leftJoin(quotes, and(eq(quotes.id, rateRequests.quoteId), eq(quotes.tenantId, rateRequests.tenantId)))
    .where(
      tenantWhere(
        scope,
        rateRequests.tenantId,
        inArray(rateRequests.status, ['sent', 'partially_answered', 'answered']),
      ),
    );
  const offers = open.length
    ? await db
        .select({
          id: rateResponses.id,
          rateRequestId: rateResponses.rateRequestId,
          partnerId: rateResponses.partnerId,
          offer: rateResponses.offer,
          validUntil: rateResponses.validUntil,
        })
        .from(rateResponses)
        .where(
          tenantWhere(
            scope,
            rateResponses.tenantId,
            inArray(
              rateResponses.rateRequestId,
              open.map((r) => r.id),
            ),
          ),
        )
    : [];
  // The company's own day: a 02:00 Dubai departure is that day, not the UTC one before.
  const iso = (d: Date | null) => (d ? localDateString(d, input.timeZone) : null);
  return {
    quotes: qs.map((q) => {
      const options = (q.options ?? []) as Array<{
        carrier?: string;
        viaCode?: string | null;
        lines?: Array<{ label?: string }>;
      }>;
      const cargo = (q.cargo ?? {}) as {
        containers?: Array<{ type: string; count: number }>;
        isHazardous?: boolean;
        temperatureControlled?: boolean;
      };
      return {
        id: q.id,
        number: q.number,
        status: q.status,
        customerId: q.customerId,
        customerName: q.customerName,
        carriers: options.flatMap((o) => (o.carrier ? [o.carrier] : [])),
        originCode: q.originCode,
        destinationCode: q.destinationCode,
        viaCodes: options.flatMap((o) => (o.viaCode ? [o.viaCode] : [])),
        containers: cargo.containers ?? [],
        cargo: [
          ...(cargo.isHazardous ? ['dg' as const] : []),
          ...(cargo.temperatureControlled ? ['reefer' as const] : []),
        ],
        validUntil: q.validUntil,
        lineLabels: options.flatMap((o) => (o.lines ?? []).flatMap((l) => (l.label ? [l.label] : []))),
      };
    }),
    shipments: sh.map((s) => ({
      id: s.id,
      ref: s.ref,
      customerId: s.customerId,
      customerName: s.customerId ? (customerOf.get(s.customerId) ?? null) : null,
      carrier: s.carrierId ? (nameOf.get(s.carrierId) ?? null) : null,
      originCode: s.originCode,
      destinationCode: s.destinationCode,
      containers: (s.containers ?? []).map((c) => ({ type: String(c.type), count: 1 })),
      cargo: [
        ...(s.isHazardous ? ['dg' as const] : []),
        ...((s.containers ?? []).some((c) => /RF|RH|REEF/i.test(String(c.type))) ? ['reefer' as const] : []),
      ],
      etd: iso(s.atd ?? s.etd),
      eta: iso(s.eta),
      departed: s.atd !== null,
    })),
    offers: offers.flatMap((o) => {
      const r = open.find((x) => x.id === o.rateRequestId)!;
      const offer = (o.offer ?? {}) as { via?: { code?: string | null } };
      const containers = Array.isArray((r.cargo as { containers?: unknown }).containers)
        ? (r.cargo as { containers: Array<{ type: string; count: number }> }).containers
        : [];
      return [
        {
          id: o.id,
          ref: r.ref,
          supplierName: nameOf.get(o.partnerId) ?? '',
          quoteNumber: r.quoteNumber,
          originCode: (r.lane.originCode as string | null) ?? null,
          destinationCode: (r.lane.destinationCode as string | null) ?? null,
          viaCode: offer.via?.code ?? null,
          containers,
          validUntil: o.validUntil,
        },
      ];
    }),
  };
}

/** The carriers and suppliers an advisory's carrier name may be (core `sameCarrier` picks it, B264). */
export async function carrierCandidates(scope: TenantDb) {
  const rows = await unwrap(scope)
    .select({ id: organizations.id, name: organizations.name, kind: organizations.kind })
    .from(organizations)
    .where(
      tenantWhere(
        scope,
        organizations.tenantId,
        inArray(organizations.kind, ['carrier', 'partner_agent', 'supplier']),
        sql`${organizations.archivedAt} is null`,
      ),
    );
  return rows;
}
