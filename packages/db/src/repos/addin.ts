import { and, desc, eq, inArray } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import { approvals, messages, quotes, shipments } from '../schema';

// The Outlook add-in's lookups (02 §2.15): the open email, found by its Internet message id within the
// signed-in user's company only, and the quote and approval the crew made from it.

/** Office.js gives the id with or without angle brackets; both forms are tried. */
function idForms(internetMessageId: string): string[] {
  const bare = internetMessageId.trim().replace(/^<|>$/g, '');
  return [...new Set([`<${bare}>`, bare])];
}

export async function messageByInternetId(scope: TenantDb, internetMessageId: string) {
  if (!internetMessageId.trim()) return null;
  const [row] = await unwrap(scope)
    .select({
      id: messages.id,
      subject: messages.subject,
      fromName: messages.fromName,
      fromAddress: messages.fromAddress,
      receivedAt: messages.receivedAt,
      bodyText: messages.bodyText,
      classification: messages.classification,
      status: messages.status,
      shipmentId: messages.shipmentId,
      shipmentRef: shipments.ref,
      shipmentMode: shipments.mode,
      shipmentStage: shipments.stage,
      shipmentOrigin: shipments.originName,
      shipmentDestination: shipments.destinationName,
    })
    .from(messages)
    .leftJoin(
      shipments,
      and(eq(shipments.id, messages.shipmentId), eq(shipments.tenantId, messages.tenantId)),
    )
    .where(
      tenantWhere(
        scope,
        messages.tenantId,
        eq(messages.source, 'live'),
        inArray(messages.internetMessageId, idForms(internetMessageId)),
      ),
    )
    .orderBy(desc(messages.receivedAt))
    .limit(1);
  return row ?? null;
}

/** The quote drafted from a request email and its newest send_quote approval (pending first). */
export async function quoteForMessage(scope: TenantDb, messageId: string) {
  const [quote] = await unwrap(scope)
    .select({ id: quotes.id })
    .from(quotes)
    .where(tenantWhere(scope, quotes.tenantId, eq(quotes.requestMessageId, messageId)))
    .orderBy(desc(quotes.createdAt))
    .limit(1);
  if (!quote) return null;
  const [approval] = await unwrap(scope)
    .select({
      id: approvals.id,
      status: approvals.status,
      payload: approvals.payload,
      confidence: approvals.confidence,
      createdAt: approvals.createdAt,
      assignedUserId: approvals.assignedUserId,
    })
    .from(approvals)
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        eq(approvals.kind, 'send_quote'),
        eq(approvals.subjectId, quote.id),
      ),
    )
    .orderBy(desc(eq(approvals.status, 'pending')), desc(approvals.createdAt))
    .limit(1);
  return { quoteId: quote.id, approval: approval ?? null };
}
