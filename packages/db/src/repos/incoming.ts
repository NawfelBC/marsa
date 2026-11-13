import type { CrewRoleKey } from '@marsa/core/crew';
import {
  incomingCard,
  type IncomingApproval,
  type IncomingCard,
  type IncomingTask,
} from '@marsa/core/incoming';
import { and, asc, desc, eq, gte, inArray, or, sql } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import {
  approvals,
  crewTasks,
  files,
  messages,
  quotes,
  rateRequestRecipients,
  rateRequests,
} from '../schema';

// "Incoming" on Live (B280): the latest emails and WhatsApp messages stored for the tenant, each with the
// crew's tasks on it, its quote, its rate request and the approvals they led to. The words are built in
// `@marsa/core/incoming`; this only reads, tenant-scoped.

/** Newest first: messages stored since `since` (real time), at most `limit`. */
export async function incomingSince(
  scope: TenantDb,
  input: { since: Date; limit: number; now: Date },
): Promise<IncomingCard[]> {
  const rows = await unwrap(scope)
    .select({
      id: messages.id,
      channel: messages.channel,
      fromName: messages.fromName,
      fromAddress: messages.fromAddress,
      subject: messages.subject,
      status: messages.status,
      classification: messages.classification,
      ignoredReason: messages.ignoredReason,
      headers: messages.headers,
      forwardedByName: messages.forwardedByName,
      forwardedByAddress: messages.forwardedByAddress,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(
      tenantWhere(
        scope,
        messages.tenantId,
        eq(messages.direction, 'inbound'),
        eq(messages.source, 'live'),
        inArray(messages.channel, ['email', 'whatsapp']),
        gte(messages.createdAt, input.since),
      ),
    )
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(Math.min(Math.max(input.limit, 1), 100));
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);

  const [attachments, quoteRows] = await Promise.all([
    unwrap(scope)
      .select({ messageId: files.messageId, filename: files.filename })
      .from(files)
      .where(tenantWhere(scope, files.tenantId, inArray(files.messageId, ids)))
      .orderBy(asc(files.createdAt)),
    unwrap(scope)
      .select({
        id: quotes.id,
        number: quotes.number,
        status: quotes.status,
        handedToPersonReason: quotes.handedToPersonReason,
        originName: quotes.originName,
        originCode: quotes.originCode,
        destinationName: quotes.destinationName,
        destinationCode: quotes.destinationCode,
        requestMessageId: quotes.requestMessageId,
        createdAt: quotes.createdAt,
      })
      .from(quotes)
      .where(tenantWhere(scope, quotes.tenantId, inArray(quotes.requestMessageId, ids)))
      .orderBy(asc(quotes.createdAt)),
  ]);
  const quoteIds = quoteRows.map((q) => q.id);
  const requests = quoteIds.length
    ? await unwrap(scope)
        .select({
          id: rateRequests.id,
          ref: rateRequests.ref,
          status: rateRequests.status,
          quoteId: rateRequests.quoteId,
          suppliers: sql<number>`(select count(*)::int from ${rateRequestRecipients} r where r.rate_request_id = ${rateRequests.id} and r.tenant_id = ${rateRequests.tenantId})`,
        })
        .from(rateRequests)
        .where(tenantWhere(scope, rateRequests.tenantId, inArray(rateRequests.quoteId, quoteIds)))
        .orderBy(desc(rateRequests.createdAt))
    : [];
  const requestIds = requests.map((r) => r.id);
  const fileIds = attachments.length
    ? (
        await unwrap(scope)
          .select({ id: files.id, messageId: files.messageId })
          .from(files)
          .where(tenantWhere(scope, files.tenantId, inArray(files.messageId, ids)))
      ).map((f) => ({ id: f.id, messageId: f.messageId! }))
    : [];

  const subjectIds = [...ids, ...quoteIds, ...requestIds, ...fileIds.map((f) => f.id)];
  const [taskRows, approvalRows] = await Promise.all([
    unwrap(scope)
      .select({
        roleKey: crewTasks.roleKey,
        kind: crewTasks.kind,
        status: crewTasks.status,
        title: crewTasks.title,
        summary: crewTasks.summary,
        startedAt: crewTasks.startedAt,
        finishedAt: crewTasks.finishedAt,
        subjectType: crewTasks.subjectType,
        subjectId: crewTasks.subjectId,
      })
      .from(crewTasks)
      .where(
        tenantWhere(
          scope,
          crewTasks.tenantId,
          or(
            and(eq(crewTasks.subjectType, 'message'), inArray(crewTasks.subjectId, ids)),
            quoteIds.length
              ? and(eq(crewTasks.subjectType, 'quote'), inArray(crewTasks.subjectId, quoteIds))
              : undefined,
            requestIds.length
              ? and(eq(crewTasks.subjectType, 'rate_request'), inArray(crewTasks.subjectId, requestIds))
              : undefined,
          ),
        ),
      )
      .orderBy(asc(crewTasks.startedAt)),
    unwrap(scope)
      .select({
        id: approvals.id,
        kind: approvals.kind,
        status: approvals.status,
        title: approvals.title,
        amountMinor: approvals.amountMinor,
        currency: approvals.currency,
        subjectId: approvals.subjectId,
        createdAt: approvals.createdAt,
      })
      .from(approvals)
      .where(tenantWhere(scope, approvals.tenantId, inArray(approvals.subjectId, subjectIds)))
      .orderBy(desc(approvals.createdAt)),
  ]);

  const nowIso = input.now.toISOString();
  return rows.map((m) => {
    const quote = quoteRows.filter((q) => q.requestMessageId === m.id).at(-1) ?? null;
    const request = quote ? (requests.find((r) => r.quoteId === quote.id) ?? null) : null;
    const mine = new Set<string>([
      m.id,
      ...(quote ? [quote.id] : []),
      ...(request ? [request.id] : []),
      ...fileIds.filter((f) => f.messageId === m.id).map((f) => f.id),
    ]);
    const tasks: IncomingTask[] = taskRows
      .filter((t) => t.subjectId !== null && mine.has(t.subjectId))
      .map((t) => ({
        roleKey: t.roleKey as CrewRoleKey,
        kind: t.kind,
        status: t.status,
        title: t.title,
        summary: t.summary,
        startedAt: t.startedAt.toISOString(),
        finishedAt: t.finishedAt?.toISOString() ?? null,
      }));
    const linked: IncomingApproval[] = approvalRows
      .filter((a) => a.subjectId !== null && mine.has(a.subjectId))
      .map((a) => ({
        id: a.id,
        kind: a.kind,
        status: a.status,
        title: a.title,
        amountMinor: a.amountMinor === null ? null : Number(a.amountMinor),
        currency: a.currency,
      }));
    const place = (name: string | null, code: string | null) => name ?? code;
    const from = place(quote?.originName ?? null, quote?.originCode ?? null);
    const to = place(quote?.destinationName ?? null, quote?.destinationCode ?? null);
    return incomingCard({
      message: {
        id: m.id,
        channel: m.channel === 'whatsapp' ? 'whatsapp' : 'email',
        fromName: m.fromName,
        fromAddress: m.fromAddress,
        subject: m.subject,
        attachments: attachments.filter((a) => a.messageId === m.id).map((a) => a.filename),
        status: m.status,
        classification: m.classification,
        ignoredReason: m.ignoredReason,
        storedAt: m.createdAt.toISOString(),
        simulated: Boolean(m.headers['x-marsa-simulated']),
        forwardedBy: m.forwardedByName ?? m.forwardedByAddress,
      },
      tasks,
      quote: quote
        ? {
            id: quote.id,
            number: quote.number,
            status: quote.status,
            handedToPersonReason: quote.handedToPersonReason,
            route: from && to ? `${from} → ${to}` : null,
          }
        : null,
      rateRequest: request
        ? { id: request.id, ref: request.ref, status: request.status, suppliers: request.suppliers }
        : null,
      approvals: linked,
      now: nowIso,
    });
  });
}
