import type { FieldLocations } from '@marsa/core/xray';
import type { FieldResult } from '@marsa/core/crosscheck';
import { mergeCheck } from '@marsa/core/crosscheck-merge';
import { WAITING_FOR_AI_DOCUMENT } from '@marsa/core/copy';
import { COMPARED_TYPES, unclearPaths } from '@marsa/core/crosscheck-sources';
import type { DocType, DocumentStatus, StatusFlag } from '@marsa/core/enums';
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, notInArray, or, sql } from 'drizzle-orm';
import { writeAudit } from '../audit';
import { checkDetails, otherBlocker } from './check-details';
import { inTransaction, tenantWhere, unwrap, type TenantDb } from '../scope';
import {
  approvals,
  checks,
  contacts,
  documentRequirements,
  documents,
  files,
  memoryItems,
  messages,
  organizations,
  shipmentEvents,
  shipments,
} from '../schema';

// The Documentation Officer's data (02 §3.2): documents found in a file, their extractions, versions
// per shipment, the requirement each one satisfies, and the shipment's cross-check rows.

export type DocumentRow = typeof documents.$inferSelect;

/** A file with the message it came with, for extraction. */
export async function fileForExtraction(scope: TenantDb, fileId: string) {
  const [row] = await unwrap(scope)
    .select({
      file: files,
      subject: messages.subject,
      fromAddress: messages.fromAddress,
      messageShipmentId: messages.shipmentId,
      organizationId: messages.organizationId,
    })
    .from(files)
    .leftJoin(messages, and(eq(messages.id, files.messageId), eq(messages.tenantId, files.tenantId)))
    .where(tenantWhere(scope, files.tenantId, eq(files.id, fileId)))
    .limit(1);
  return row ?? null;
}

export async function documentsOfFile(scope: TenantDb, fileId: string): Promise<DocumentRow[]> {
  return unwrap(scope)
    .select()
    .from(documents)
    .where(tenantWhere(scope, documents.tenantId, eq(documents.fileId, fileId)))
    .orderBy(asc(documents.pageStart));
}

/**
 * The documents of an earlier file with the same content (02 §3.2 edge case 11: the same document sent
 * twice), so the copy becomes a duplicate version instead of new checks.
 */
export async function earlierCopy(
  scope: TenantDb,
  input: { fileId: string; sha256: string },
): Promise<DocumentRow[]> {
  const [earlier] = await unwrap(scope)
    .select({ id: files.id })
    .from(files)
    .innerJoin(documents, and(eq(documents.fileId, files.id), eq(documents.tenantId, files.tenantId)))
    .where(
      tenantWhere(
        scope,
        files.tenantId,
        eq(files.sha256, input.sha256),
        ne(files.id, input.fileId),
        isNull(documents.duplicateOfId),
        ne(documents.status, 'failed'),
      ),
    )
    .orderBy(asc(files.createdAt))
    .limit(1);
  return earlier ? documentsOfFile(scope, earlier.id) : [];
}

export async function setPageCount(scope: TenantDb, fileId: string, pageCount: number) {
  await unwrap(scope)
    .update(files)
    .set({ pageCount })
    .where(tenantWhere(scope, files.tenantId, eq(files.id, fileId)));
}

export interface SegmentInput {
  docType: DocType;
  docTypeConfidence: number | null;
  isDraft: boolean;
  pageStart: number | null;
  pageEnd: number | null;
  status?: DocumentStatus;
  failureReason?: string | null;
  duplicateOfId?: string | null;
  extracted?: Record<string, unknown> | null;
  overallConfidence?: number | null;
  aiCallId?: string | null;
}

/**
 * One row per document found in the file (idempotent: unique per file and page range, so a retried job
 * finds the rows it made). Returns the rows in page order.
 */
export async function createDocuments(
  scope: TenantDb,
  input: { fileId: string; messageId: string | null; shipmentId: string | null; segments: SegmentInput[] },
): Promise<DocumentRow[]> {
  if (input.segments.length > 0) {
    await unwrap(scope)
      .insert(documents)
      .values(
        input.segments.map((s) => ({
          tenantId: scope.tenantId,
          fileId: input.fileId,
          messageId: input.messageId,
          shipmentId: input.shipmentId,
          docType: s.docType,
          docTypeConfidence: s.docTypeConfidence,
          isDraft: s.isDraft,
          pageStart: s.pageStart,
          pageEnd: s.pageEnd,
          status: s.status ?? 'received',
          failureReason: s.failureReason ?? null,
          duplicateOfId: s.duplicateOfId ?? null,
          extracted: s.extracted ?? null,
          overallConfidence: s.overallConfidence ?? null,
          aiCallId: s.aiCallId ?? null,
        })),
      )
      .onConflictDoNothing();
  }
  return documentsOfFile(scope, input.fileId);
}

/** Claims a document for extraction; false when another run has it or it is done. */
export async function startExtraction(scope: TenantDb, id: string): Promise<boolean> {
  const rows = await unwrap(scope)
    .update(documents)
    .set({ status: 'extracting' })
    .where(
      tenantWhere(
        scope,
        documents.tenantId,
        eq(documents.id, id),
        or(
          inArray(documents.status, ['received', 'extracting']),
          // Left waiting by an AI outage: a retry reads it again (02 §4.8).
          and(eq(documents.status, 'failed'), eq(documents.failureReason, WAITING_FOR_AI_DOCUMENT)),
        ),
      ),
    )
    .returning({ id: documents.id });
  return rows.length > 0;
}

export async function saveExtraction(
  scope: TenantDb,
  id: string,
  input: {
    extracted: Record<string, unknown>;
    overallConfidence: number;
    status: Extract<DocumentStatus, 'extracted' | 'needs_review'>;
    aiCallId: string | null;
    schemaVersion: number;
    isDraft?: boolean;
    now: Date;
  },
) {
  await unwrap(scope)
    .update(documents)
    .set({
      extracted: input.extracted,
      overallConfidence: input.overallConfidence,
      status: input.status,
      aiCallId: input.aiCallId,
      extractionSchemaVersion: input.schemaVersion,
      extractedAt: input.now,
      failureReason: null,
      ...(input.isDraft === undefined ? {} : { isDraft: input.isDraft }),
    })
    .where(tenantWhere(scope, documents.tenantId, eq(documents.id, id)));
}

/** Where the evidence quotes sit on their pages (FEATURES-WOW §3 X-ray); replaces what was stored. */
export async function saveFieldLocations(scope: TenantDb, id: string, locations: FieldLocations) {
  await unwrap(scope)
    .update(documents)
    .set({ fieldLocations: locations })
    .where(tenantWhere(scope, documents.tenantId, eq(documents.id, id)));
}

export async function markFailed(
  scope: TenantDb,
  id: string,
  reason: string,
  aiCallId: string | null = null,
) {
  await unwrap(scope)
    .update(documents)
    .set({ status: 'failed', failureReason: reason.slice(0, 500), aiCallId })
    .where(tenantWhere(scope, documents.tenantId, eq(documents.id, id)));
}

export async function getDocument(scope: TenantDb, id: string): Promise<DocumentRow | null> {
  const [row] = await unwrap(scope)
    .select()
    .from(documents)
    .where(tenantWhere(scope, documents.tenantId, eq(documents.id, id)))
    .limit(1);
  return row ?? null;
}

const LABELS: Partial<Record<DocType, string>> = {
  bill_of_lading: 'Bill of Lading',
  sea_waybill: 'Sea waybill',
  air_waybill: 'Air waybill',
  commercial_invoice: 'Commercial invoice',
  packing_list: 'Packing list',
  certificate_of_origin: 'Certificate of origin',
  arrival_notice: 'Arrival notice',
  delivery_order: 'Delivery order',
};
const docLabel = (d: { docType: DocType; isDraft: boolean }) =>
  `${d.isDraft ? 'Draft ' : ''}${LABELS[d.docType] ?? d.docType.replace(/_/g, ' ')}`;

/**
 * Puts a document on a shipment (02 §3.2 steps 5–6): it becomes the newest version of its type (the
 * previous one is superseded and kept), the matching requirement is received, and the timeline says so.
 * A duplicate copy changes nothing but its shipment.
 */
export async function attachToShipment(
  scope: TenantDb,
  input: { documentId: string; shipmentId: string; now: Date },
): Promise<{ attached: boolean; requirementId: string | null; supersededId: string | null }> {
  return inTransaction(scope, async (tx) => {
    // One shipment's versions are decided one document at a time.
    await unwrap(tx).execute(
      sql`select pg_advisory_xact_lock(hashtext(${`documents:${tx.tenantId}:${input.shipmentId}`}))`,
    );
    const [doc] = await unwrap(tx)
      .select()
      .from(documents)
      .where(tenantWhere(tx, documents.tenantId, eq(documents.id, input.documentId)))
      .limit(1);
    const [shipment] = await unwrap(tx)
      .select({ id: shipments.id })
      .from(shipments)
      .where(tenantWhere(tx, shipments.tenantId, eq(shipments.id, input.shipmentId)))
      .limit(1);
    if (!doc || !shipment) return { attached: false, requirementId: null, supersededId: null };
    await unwrap(tx)
      .update(documents)
      .set({ shipmentId: shipment.id })
      .where(tenantWhere(tx, documents.tenantId, eq(documents.id, doc.id)));
    // A duplicate, an unreadable file, or a document whose type is unsure (needs review, nothing read)
    // changes nothing but its shipment: it never replaces a real version or satisfies a requirement.
    const typeUnsure = doc.status === 'needs_review' && doc.extracted === null;
    if (doc.duplicateOfId || doc.status === 'failed' || doc.docType === 'other' || typeUnsure) {
      return { attached: true, requirementId: null, supersededId: null };
    }

    // Versions follow the order the files arrived, not the order they finished reading (review M5).
    const [own] = await unwrap(tx)
      .select({ arrived: files.createdAt })
      .from(files)
      .where(tenantWhere(tx, files.tenantId, eq(files.id, doc.fileId)))
      .limit(1);
    const versions = await unwrap(tx)
      .select({
        id: documents.id,
        arrived: files.createdAt,
        status: documents.status,
        extracted: documents.extracted,
      })
      .from(documents)
      .innerJoin(files, and(eq(files.id, documents.fileId), eq(files.tenantId, documents.tenantId)))
      .where(
        tenantWhere(
          tx,
          documents.tenantId,
          eq(documents.shipmentId, shipment.id),
          eq(documents.docType, doc.docType),
          ne(documents.id, doc.id),
          isNull(documents.supersededById),
          isNull(documents.duplicateOfId),
          ne(documents.status, 'failed'),
        ),
      );
    const usable = versions.filter((c) => !(c.status === 'needs_review' && c.extracted === null));
    const newer = usable
      .filter((c) => own && c.arrived > own.arrived)
      .sort((a, b) => b.arrived.getTime() - a.arrived.getTime())[0];
    if (newer) {
      // A later version is already here: this one is history from the start.
      await unwrap(tx)
        .update(documents)
        .set({ supersededById: newer.id })
        .where(tenantWhere(tx, documents.tenantId, eq(documents.id, doc.id)));
      return { attached: true, requirementId: null, supersededId: null };
    }
    const previous = usable;
    if (previous.length > 0) {
      await unwrap(tx)
        .update(documents)
        .set({ supersededById: doc.id })
        .where(
          tenantWhere(
            tx,
            documents.tenantId,
            inArray(
              documents.id,
              previous.map((p) => p.id),
            ),
          ),
        );
    }

    // The requirement of this type; a draft B/L satisfies the draft row, a final one the final row.
    const candidates = await unwrap(tx)
      .select({
        id: documentRequirements.id,
        docType: documentRequirements.docType,
        isDraft: documentRequirements.isDraft,
        status: documentRequirements.status,
      })
      .from(documentRequirements)
      .where(
        tenantWhere(
          tx,
          documentRequirements.tenantId,
          eq(documentRequirements.shipmentId, shipment.id),
          or(
            eq(documentRequirements.docType, doc.docType),
            sql`${doc.docType} = any(${documentRequirements.alsoAccepts})`,
          ),
        ),
      );
    const requirement =
      candidates.find(
        (r) => r.docType === doc.docType && (r.isDraft === null || r.isDraft === doc.isDraft),
      ) ??
      candidates.find((r) => r.isDraft === null || r.isDraft === doc.isDraft) ??
      null;
    if (requirement && requirement.status !== 'waived') {
      await unwrap(tx)
        .update(documentRequirements)
        .set({ status: 'received', documentId: doc.id, updatedAt: input.now })
        .where(tenantWhere(tx, documentRequirements.tenantId, eq(documentRequirements.id, requirement.id)));
    }
    if (requirement && requirement.status !== 'waived') await withdrawChases(tx, requirement.id, input.now);
    await unwrap(tx)
      .insert(shipmentEvents)
      .values({
        tenantId: tx.tenantId,
        shipmentId: shipment.id,
        kind: 'document_received',
        title: `${docLabel(doc)} received`,
        actorType: 'crew',
        actorRoleKey: 'documentation_officer',
        documentId: doc.id,
        occurredAt: input.now,
      })
      .onConflictDoNothing();
    return { attached: true, requirementId: requirement?.id ?? null, supersededId: previous[0]?.id ?? null };
  });
}

/**
 * D10: a chase waiting for approval is withdrawn ("document received") once every document it asks for
 * has arrived; a combined chase still asking for another document stays.
 */
async function withdrawChases(
  tx: TenantDb,
  requirementId: string,
  now: Date,
  note = 'document received',
  /** Withdraw a combined chase too (a waived document): the next scan drafts it again for the rest. */
  whole = false,
): Promise<void> {
  const pending = await unwrap(tx)
    .select({ id: approvals.id, title: approvals.title, payload: approvals.payload })
    .from(approvals)
    .where(
      tenantWhere(
        tx,
        approvals.tenantId,
        eq(approvals.kind, 'send_chase'),
        eq(approvals.status, 'pending'),
        or(
          sql`${approvals.payload}->>'requirementId' = ${requirementId}`,
          sql`${approvals.payload}->'alsoRequirementIds' ? ${requirementId}`,
        ),
      ),
    );
  for (const a of pending) {
    const covered = [
      a.payload.requirementId,
      ...(Array.isArray(a.payload.alsoRequirementIds) ? a.payload.alsoRequirementIds : []),
    ].filter((r): r is string => typeof r === 'string');
    const [stillMissing] = await unwrap(tx)
      .select({ id: documentRequirements.id })
      .from(documentRequirements)
      .where(
        tenantWhere(
          tx,
          documentRequirements.tenantId,
          inArray(documentRequirements.id, covered),
          eq(documentRequirements.status, 'missing'),
        ),
      )
      .limit(1);
    if (stillMissing && !whole) continue;
    await unwrap(tx)
      .update(approvals)
      .set({ status: 'cancelled', decisionNote: note, updatedAt: now })
      .where(tenantWhere(tx, approvals.tenantId, eq(approvals.id, a.id), eq(approvals.status, 'pending')));
    await writeAudit(tx, {
      action: 'approval.cancelled',
      summary: `“${a.title}” was withdrawn: ${note}`,
      subjectType: 'approval',
      subjectId: a.id,
    });
  }
}

/** The newest readable version of each compared document type on the shipment (02 §3.2 step 7). */
export async function latestDocuments(scope: TenantDb, shipmentId: string) {
  return (
    unwrap(scope)
      .select({
        id: documents.id,
        docType: documents.docType,
        isDraft: documents.isDraft,
        status: documents.status,
        extracted: documents.extracted,
        overallConfidence: documents.overallConfidence,
        fileId: documents.fileId,
        pageStart: documents.pageStart,
        pageEnd: documents.pageEnd,
        fieldLocations: documents.fieldLocations,
        messageId: documents.messageId,
        createdAt: documents.createdAt,
        senderName: organizations.name,
        senderOrgId: messages.organizationId,
        fromName: messages.fromName,
      })
      .from(documents)
      .leftJoin(
        messages,
        and(eq(messages.id, documents.messageId), eq(messages.tenantId, documents.tenantId)),
      )
      .leftJoin(
        organizations,
        and(eq(organizations.id, messages.organizationId), eq(organizations.tenantId, documents.tenantId)),
      )
      .where(
        tenantWhere(
          scope,
          documents.tenantId,
          eq(documents.shipmentId, shipmentId),
          inArray(documents.docType, COMPARED_TYPES),
          inArray(documents.status, ['extracted', 'needs_review', 'verified']),
          isNull(documents.supersededById),
          isNull(documents.duplicateOfId),
        ),
      )
      // Page order within a file, so the comparison reads the same on every run.
      .orderBy(desc(documents.createdAt), asc(documents.pageStart))
  );
}

export interface SavedCrossCheck {
  /** Open mismatches (fail) after this run, oldest first. */
  openFails: Array<{ id: string; field: string }>;
  /** Open warnings after this run. */
  openWarns: Array<{ id: string; field: string }>;
  /** Fields that became a mismatch in this run (new or reopened). */
  raised: string[];
  /** Fields a newer document fixed in this run. */
  corrected: string[];
}

/**
 * Writes a run of the cross-check (B54): one row per shipment and field, merged with what is stored, and
 * rows for fields no longer compared are dismissed. Same transaction for the whole run.
 */
export async function saveCrossCheck(
  scope: TenantDb,
  input: { shipmentId: string; results: FieldResult[]; now: Date },
): Promise<SavedCrossCheck> {
  return inTransaction(scope, async (tx) => {
    await unwrap(tx).execute(
      sql`select pg_advisory_xact_lock(hashtext(${`crosscheck:${tx.tenantId}:${input.shipmentId}`}))`,
    );
    const stored = await unwrap(tx)
      .select()
      .from(checks)
      .where(
        tenantWhere(
          tx,
          checks.tenantId,
          eq(checks.kind, 'doc_crosscheck'),
          eq(checks.subjectType, 'shipment'),
          eq(checks.subjectId, input.shipmentId),
        ),
      );
    const byField = new Map(stored.map((c) => [c.field, c]));
    const raised: string[] = [];
    const corrected: string[] = [];
    for (const r of input.results) {
      const existing = byField.get(r.field);
      const write = mergeCheck(
        existing
          ? {
              result: existing.result,
              status: existing.status,
              resolution: existing.resolution,
              fingerprint:
                typeof existing.details.fingerprint === 'string' ? existing.details.fingerprint : '',
              docTypes: Array.isArray(existing.details.values)
                ? (existing.details.values as Array<{ documentId: unknown; docType: string }>)
                    .filter((v) => v.documentId !== null)
                    .map((v) => v.docType)
                : [],
            }
          : null,
        r,
      );
      const details = checkDetails(r, input.now);
      if (write.action === 'keep') continue;
      if (write.action === 'insert') {
        await unwrap(tx).insert(checks).values({
          tenantId: tx.tenantId,
          kind: 'doc_crosscheck',
          subjectType: 'shipment',
          subjectId: input.shipmentId,
          field: r.field,
          result: write.result,
          severity: r.severity,
          message: r.message,
          details,
          status: write.status,
          createdAt: input.now,
        });
        if (write.result !== 'pass') raised.push(r.field);
        continue;
      }
      const keepsMismatch = write.corrected || (write.result !== 'pass' && r.result === 'pass');
      await unwrap(tx)
        .update(checks)
        .set({
          result: write.result,
          // A corrected mismatch keeps its severity and message: the record of what was caught.
          ...(keepsMismatch ? {} : { severity: r.severity, message: r.message }),
          details,
          status: write.status,
          resolution: write.resolution,
          ...(write.status === 'open' ? { resolvedBy: null, resolvedAt: null } : {}),
          ...(write.corrected ? { resolvedAt: input.now, resolvedBy: null } : {}),
        })
        .where(tenantWhere(tx, checks.tenantId, eq(checks.id, existing!.id)));
      if (write.reopened) raised.push(r.field);
      if (write.corrected) corrected.push(r.field);
    }
    // Matches no longer compared (a document was replaced by one without the field) are set aside.
    const compared = input.results.map((r) => r.field);
    await unwrap(tx)
      .update(checks)
      .set({ status: 'dismissed' })
      .where(
        tenantWhere(
          tx,
          checks.tenantId,
          eq(checks.kind, 'doc_crosscheck'),
          eq(checks.subjectType, 'shipment'),
          eq(checks.subjectId, input.shipmentId),
          // An open mismatch stays open until a readable document resolves it (review H1).
          ne(checks.status, 'open'),
          ne(checks.status, 'dismissed'),
          compared.length ? notInArray(checks.field, compared) : undefined,
        ),
      );
    const open = await unwrap(tx)
      .select({ id: checks.id, field: checks.field, result: checks.result })
      .from(checks)
      .where(
        tenantWhere(
          tx,
          checks.tenantId,
          eq(checks.kind, 'doc_crosscheck'),
          eq(checks.subjectType, 'shipment'),
          eq(checks.subjectId, input.shipmentId),
          eq(checks.status, 'open'),
        ),
      )
      .orderBy(asc(checks.createdAt), asc(checks.field));
    const pick = (result: 'fail' | 'warn') =>
      open.filter((o) => o.result === result).map((o) => ({ id: o.id, field: o.field ?? '' }));
    return { openFails: pick('fail'), openWarns: pick('warn'), raised, corrected };
  });
}

export async function crossCheckRows(scope: TenantDb, shipmentId: string) {
  return unwrap(scope)
    .select()
    .from(checks)
    .where(
      tenantWhere(
        scope,
        checks.tenantId,
        eq(checks.kind, 'doc_crosscheck'),
        eq(checks.subjectType, 'shipment'),
        eq(checks.subjectId, shipmentId),
        ne(checks.status, 'dismissed'),
      ),
    )
    .orderBy(asc(checks.createdAt));
}

/** Links open mismatches to the approval that asks for their correction. */
export async function linkChecksToApproval(scope: TenantDb, checkIds: string[], approvalId: string) {
  if (checkIds.length === 0) return;
  await unwrap(scope)
    .update(checks)
    .set({ approvalId })
    .where(tenantWhere(scope, checks.tenantId, inArray(checks.id, checkIds)));
}

/**
 * A person says the documents are right as they are (02 §2.7 "Mark B/L as correct"): the open
 * mismatches are resolved as an accepted difference with the reason, and audited.
 */
export async function acceptDifference(
  scope: TenantDb,
  input: { shipmentId: string; checkIds: string[]; reason: string; userId: string; now: Date },
): Promise<string[]> {
  return inTransaction(scope, async (tx) => {
    // The same lock as a check run, so a run in flight cannot reopen what the person just accepted.
    await unwrap(tx).execute(
      sql`select pg_advisory_xact_lock(hashtext(${`crosscheck:${tx.tenantId}:${input.shipmentId}`}))`,
    );
    const rows = await unwrap(tx)
      .update(checks)
      .set({
        status: 'resolved',
        resolution: 'accepted_difference',
        resolvedBy: input.userId,
        resolvedAt: input.now,
        details: sql`${checks.details} || ${JSON.stringify({ acceptedReason: input.reason })}::jsonb`,
      })
      .where(
        tenantWhere(
          tx,
          checks.tenantId,
          inArray(checks.id, input.checkIds),
          eq(checks.subjectId, input.shipmentId),
          eq(checks.status, 'open'),
        ),
      )
      .returning({ id: checks.id, field: checks.field });
    if (rows.length > 0) {
      await writeAudit(tx, {
        action: 'check.accepted',
        summary: `Accepted the document difference${rows.length > 1 ? 's' : ''} (${rows.map((r) => r.field).join(', ')}): ${input.reason}`,
        subjectType: 'shipment',
        subjectId: input.shipmentId,
        details: { checkIds: rows.map((r) => r.id), reason: input.reason },
        feed: true,
      });
    }
    return rows.map((r) => r.id);
  });
}

/**
 * A person corrects an extracted value (02 §3.2 edge case 12): it becomes the verified value
 * (confidence 1), and the correction is a memory example for reading that document type from that
 * sender. The caller re-runs the cross-check.
 */
export async function correctField(
  scope: TenantDb,
  input: { documentId: string; path: string; value: string | number | null; userId: string; now: Date },
): Promise<
  { ok: true; shipmentId: string | null; before: unknown } | { ok: false; code: 'not_found' | 'invalid_path' }
> {
  return inTransaction(scope, async (tx) => {
    const [doc] = await unwrap(tx)
      .select()
      .from(documents)
      .where(tenantWhere(tx, documents.tenantId, eq(documents.id, input.documentId)))
      .for('update')
      .limit(1);
    if (!doc?.extracted) return { ok: false, code: 'not_found' };
    const extracted = structuredClone(doc.extracted);
    const keys = input.path.split('.');
    let node: unknown = extracted;
    for (const k of keys)
      node = node && typeof node === 'object' ? (node as Record<string, unknown>)[k] : undefined;
    if (!node || typeof node !== 'object' || !('value' in node) || !('confidence' in node)) {
      return { ok: false, code: 'invalid_path' };
    }
    const field = node as { value: unknown; confidence: number; source: unknown; correctedBy?: string };
    const before = field.value;
    field.value = input.value;
    field.confidence = 1;
    field.correctedBy = input.userId;
    // The last value too unclear to use is now confirmed: the document is used in checks again (06 §8.3).
    const stillUnclear = unclearPaths(extracted).length > 0;
    await unwrap(tx)
      .update(documents)
      .set({
        extracted,
        verifiedBy: input.userId,
        verifiedAt: input.now,
        ...(doc.status === 'needs_review' && !stillUnclear ? { status: 'extracted' as const } : {}),
      })
      .where(tenantWhere(tx, documents.tenantId, eq(documents.id, doc.id)));
    const [message] = doc.messageId
      ? await unwrap(tx)
          .select({ organizationId: messages.organizationId, fromAddress: messages.fromAddress })
          .from(messages)
          .where(tenantWhere(tx, messages.tenantId, eq(messages.id, doc.messageId)))
          .limit(1)
      : [];
    const label = docLabel(doc);
    await unwrap(tx)
      .insert(memoryItems)
      .values({
        tenantId: tx.tenantId,
        crewRoleKey: 'documentation_officer',
        promptKey: `document.extract.${doc.docType === 'sea_waybill' ? 'bill_of_lading' : doc.docType}`,
        kind: 'example',
        title: `Corrected ${input.path} on a ${label.toLowerCase()}`,
        context: { documentId: doc.id, path: input.path, from: message?.fromAddress ?? null },
        before: { [input.path]: before },
        after: { [input.path]: input.value },
        scope: {
          docType: doc.docType,
          ...(message?.organizationId ? { organizationId: message.organizationId } : {}),
        },
        createdBy: input.userId,
        active: true,
      });
    await writeAudit(tx, {
      action: 'document.corrected',
      summary: `Corrected ${input.path} on the ${label.toLowerCase()} from ${JSON.stringify(before)} to ${JSON.stringify(input.value)}`,
      subjectType: 'document',
      subjectId: doc.id,
      details: { path: input.path, before, after: input.value },
    });
    return { ok: true, shipmentId: doc.shipmentId, before };
  });
}

const ISSUER: Partial<Record<DocType, 'carrier' | 'shipper'>> = {
  bill_of_lading: 'carrier',
  sea_waybill: 'carrier',
  air_waybill: 'carrier',
  arrival_notice: 'carrier',
  delivery_order: 'carrier',
  commercial_invoice: 'shipper',
  packing_list: 'shipper',
  certificate_of_origin: 'shipper',
};

export interface CorrectionRecipient {
  email: string | null;
  name: string | null;
  organizationId: string | null;
  organizationName: string | null;
  /** Null when not known: the tenant's default draft language applies. */
  language: 'en' | 'ar' | null;
  /** The mailbox the document came in on, to answer from it, and the email to reply to. */
  mailboxId: string | null;
  messageId: string | null;
}

/**
 * Who issued a document and should correct it (02 §3.2 step 8): the sender of the email that brought
 * it, else the shipment's carrier (B/L, AWB, notices) or shipper (invoice, packing list, certificate)
 * through its primary contact.
 */
export async function correctionRecipient(
  scope: TenantDb,
  input: { documentId: string; shipmentId: string },
): Promise<CorrectionRecipient> {
  const [doc] = await unwrap(scope)
    .select({
      docType: documents.docType,
      messageId: documents.messageId,
      fromAddress: messages.fromAddress,
      fromName: messages.fromName,
      mailboxId: messages.mailboxId,
      messageOrgId: messages.organizationId,
    })
    .from(documents)
    .leftJoin(messages, and(eq(messages.id, documents.messageId), eq(messages.tenantId, documents.tenantId)))
    .where(tenantWhere(scope, documents.tenantId, eq(documents.id, input.documentId)))
    .limit(1);
  const [shipment] = await unwrap(scope)
    .select({ carrierId: shipments.carrierId, shipperId: shipments.shipperId })
    .from(shipments)
    .where(tenantWhere(scope, shipments.tenantId, eq(shipments.id, input.shipmentId)))
    .limit(1);
  const issuer = doc ? ISSUER[doc.docType] : undefined;
  const organizationId =
    doc?.messageOrgId ??
    (issuer === 'carrier' ? shipment?.carrierId : issuer === 'shipper' ? shipment?.shipperId : null) ??
    null;
  const [org] = organizationId
    ? await unwrap(scope)
        .select({ name: organizations.name, language: organizations.preferredLanguage })
        .from(organizations)
        .where(tenantWhere(scope, organizations.tenantId, eq(organizations.id, organizationId)))
        .limit(1)
    : [];
  let email = doc?.fromAddress ?? null;
  let name = doc?.fromAddress ? doc.fromName : null;
  if (!email && organizationId) {
    const [contact] = await unwrap(scope)
      .select({ email: contacts.email, name: contacts.name })
      .from(contacts)
      .where(
        tenantWhere(
          scope,
          contacts.tenantId,
          eq(contacts.organizationId, organizationId),
          isNotNull(contacts.email),
          isNull(contacts.optedOutAt),
        ),
      )
      .orderBy(desc(contacts.isPrimary), asc(contacts.createdAt))
      .limit(1);
    email = contact?.email ?? null;
    name = contact?.name ?? null;
  }
  return {
    email,
    name,
    organizationId,
    organizationName: org?.name ?? null,
    // Null when not known: the tenant's default draft language applies.
    language: org?.language === 'ar' || org?.language === 'en' ? org.language : null,
    mailboxId: doc?.mailboxId ?? null,
    messageId: doc?.messageId ?? null,
  };
}

/**
 * References read from a document fill the shipment's empty reference fields (02 §3.2 step 5: never
 * overwrite what a person entered), so later emails quoting them link by code.
 */
export async function fillShipmentRefs(
  scope: TenantDb,
  input: { shipmentId: string; mblNo?: string | null; awbNo?: string | null },
): Promise<string[]> {
  return inTransaction(scope, async (tx) => {
    const [s] = await unwrap(tx)
      .select({ mblNo: shipments.mblNo, awbNo: shipments.awbNo, refs: shipments.refsNormalized })
      .from(shipments)
      .where(tenantWhere(tx, shipments.tenantId, eq(shipments.id, input.shipmentId)))
      .for('update')
      .limit(1);
    if (!s) return [];
    const set: { mblNo?: string; awbNo?: string } = {};
    if (!s.mblNo && input.mblNo) set.mblNo = input.mblNo.trim();
    if (!s.awbNo && input.awbNo) set.awbNo = input.awbNo.trim();
    const added = Object.values(set)
      .map((v) => v.toUpperCase().replace(/[\s\-./]/g, ''))
      .filter((v) => v && !s.refs.includes(v));
    if (Object.keys(set).length === 0) return [];
    await unwrap(tx)
      .update(shipments)
      .set({ ...set, refsNormalized: [...s.refs, ...added] })
      .where(tenantWhere(tx, shipments.tenantId, eq(shipments.id, input.shipmentId)));
    return Object.keys(set);
  });
}

/**
 * The shipment's flag after a cross-check (02 §3.2 step 8, §2.7): an open mismatch makes it `attention`,
 * or `blocked` when its deadline is within 48 hours; when the last one is resolved it goes back to `ok`
 * unless another blocker remains (another open failed check, or a required document overdue). A flag
 * raised for something else (a border hold) is left alone.
 */
export async function applyMismatchFlag(
  scope: TenantDb,
  input: {
    shipmentId: string;
    openFails: number;
    blocking: boolean;
    now: Date;
    /** Mismatches were open before: only then may the flag clear (it may have been set for other reasons). */
    hadOpenFails: boolean;
  },
): Promise<StatusFlag | null> {
  return inTransaction(scope, async (tx) => {
    const [s] = await unwrap(tx)
      .select({ flag: shipments.statusFlag })
      .from(shipments)
      .where(tenantWhere(tx, shipments.tenantId, eq(shipments.id, input.shipmentId)))
      .for('update')
      .limit(1);
    if (!s) return null;
    let next: StatusFlag = s.flag;
    if (input.openFails > 0) {
      if (input.blocking) next = 'blocked';
      else if (s.flag === 'ok') next = 'attention';
    } else if (input.hadOpenFails && (s.flag === 'attention' || s.flag === 'blocked')) {
      if (!(await otherBlocker(tx, input.shipmentId, input.now))) next = 'ok';
    }
    if (next !== s.flag) {
      await unwrap(tx)
        .update(shipments)
        .set({ statusFlag: next, updatedAt: input.now })
        .where(tenantWhere(tx, shipments.tenantId, eq(shipments.id, input.shipmentId)));
    }
    return next;
  });
}

/** Live correction approvals of a shipment (one should be open at a time, 02 §3.2 step 8). */
export async function pendingMismatchApprovals(scope: TenantDb, shipmentId: string) {
  return unwrap(scope)
    .select({ id: approvals.id, idempotencyKey: approvals.idempotencyKey, status: approvals.status })
    .from(approvals)
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        eq(approvals.shipmentId, shipmentId),
        eq(approvals.kind, 'resolve_mismatch'),
        eq(approvals.status, 'pending'),
      ),
    );
}

export async function recordCheckEvent(
  scope: TenantDb,
  input: {
    shipmentId: string;
    kind: 'mismatch_flagged' | 'document_checked';
    title: string;
    approvalId?: string | null;
    now: Date;
  },
) {
  await unwrap(scope)
    .insert(shipmentEvents)
    .values({
      tenantId: scope.tenantId,
      shipmentId: input.shipmentId,
      kind: input.kind,
      title: input.title,
      actorType: 'crew',
      actorRoleKey: 'documentation_officer',
      approvalId: input.approvalId ?? null,
      occurredAt: input.now,
    });
}

/**
 * The shipment a cross-check screen shows (02 §2.7: its id is the `resolve_mismatch` approval or one of
 * its check rows; both lead to the same view).
 */
export async function shipmentOfCheck(scope: TenantDb, id: string): Promise<string | null> {
  const [approval] = await unwrap(scope)
    .select({ shipmentId: approvals.shipmentId })
    .from(approvals)
    .where(
      tenantWhere(scope, approvals.tenantId, eq(approvals.id, id), eq(approvals.kind, 'resolve_mismatch')),
    )
    .limit(1);
  if (approval?.shipmentId) return approval.shipmentId;
  const [check] = await unwrap(scope)
    .select({ shipmentId: checks.subjectId })
    .from(checks)
    .where(
      tenantWhere(
        scope,
        checks.tenantId,
        eq(checks.id, id),
        eq(checks.kind, 'doc_crosscheck'),
        eq(checks.subjectType, 'shipment'),
      ),
    )
    .limit(1);
  return check?.shipmentId ?? null;
}

/** The approval holding this natural key (live, or already sent), so nothing is drafted again. */
export async function approvalForKey(scope: TenantDb, idempotencyKey: string): Promise<string | null> {
  const [row] = await unwrap(scope)
    .select({ id: approvals.id })
    .from(approvals)
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        eq(approvals.idempotencyKey, idempotencyKey),
        inArray(approvals.status, ['pending', 'approved', 'executing', 'executed', 'copied', 'failed']),
      ),
    )
    .limit(1);
  return row?.id ?? null;
}

/**
 * What the shipment's document viewer shows (02 §2.6): a requirement of the shipment with the document
 * that satisfies it, or one of its other documents. `id` is either; anything of another shipment is null.
 */
export async function documentPage(scope: TenantDb, shipmentId: string, id: string) {
  const [requirement] = await unwrap(scope)
    .select()
    .from(documentRequirements)
    .where(
      tenantWhere(
        scope,
        documentRequirements.tenantId,
        eq(documentRequirements.id, id),
        eq(documentRequirements.shipmentId, shipmentId),
      ),
    )
    .limit(1);
  const documentId = requirement ? requirement.documentId : id;
  const [doc] = documentId
    ? await unwrap(scope)
        .select({ document: documents, file: files })
        .from(documents)
        .innerJoin(files, and(eq(files.id, documents.fileId), eq(files.tenantId, documents.tenantId)))
        .where(
          tenantWhere(
            scope,
            documents.tenantId,
            eq(documents.id, documentId),
            eq(documents.shipmentId, shipmentId),
          ),
        )
        .limit(1)
    : [];
  if (!requirement && !doc) return null;
  return { requirement: requirement ?? null, document: doc?.document ?? null, file: doc?.file ?? null };
}

/**
 * "Mark verified" (02 §2.6): a person confirms what was read. The document and the requirement it
 * satisfies become verified, and the timeline says who did it.
 */
export async function verifyDocument(
  scope: TenantDb,
  input: { shipmentId: string; documentId: string; userId: string; userName: string; now: Date },
): Promise<boolean> {
  return inTransaction(scope, async (tx) => {
    const [doc] = await unwrap(tx)
      .update(documents)
      .set({ status: 'verified', verifiedBy: input.userId, verifiedAt: input.now })
      .where(
        tenantWhere(
          tx,
          documents.tenantId,
          eq(documents.id, input.documentId),
          eq(documents.shipmentId, input.shipmentId),
          // Nothing read is nothing to verify; a failed or superseded file is not the shipment's document.
          inArray(documents.status, ['extracted', 'needs_review', 'verified']),
          isNull(documents.supersededById),
        ),
      )
      .returning({ id: documents.id, docType: documents.docType, isDraft: documents.isDraft });
    if (!doc) return false;
    await unwrap(tx)
      .update(documentRequirements)
      .set({ status: 'verified', updatedAt: input.now })
      .where(
        tenantWhere(
          tx,
          documentRequirements.tenantId,
          eq(documentRequirements.documentId, doc.id),
          eq(documentRequirements.status, 'received'),
        ),
      );
    await unwrap(tx)
      .insert(shipmentEvents)
      .values({
        tenantId: tx.tenantId,
        shipmentId: input.shipmentId,
        kind: 'document_checked',
        title: `${docLabel(doc)} verified by ${input.userName}`,
        actorType: 'user',
        actorUserId: input.userId,
        documentId: doc.id,
        occurredAt: input.now,
      });
    await writeAudit(tx, {
      action: 'document.verified',
      summary: `${input.userName} verified the ${docLabel(doc).toLowerCase()}`,
      subjectType: 'shipment',
      subjectId: input.shipmentId,
      details: { documentId: doc.id },
    });
    return true;
  });
}

/**
 * "Not needed" on a missing document (02 §3.3 edge case): staff waive it with a reason; it is never chased
 * again, and a chase waiting only for it is withdrawn.
 */
export async function waiveRequirement(
  scope: TenantDb,
  input: {
    shipmentId: string;
    requirementId: string;
    reason: string;
    userId: string;
    userName: string;
    now: Date;
  },
): Promise<boolean> {
  return inTransaction(scope, async (tx) => {
    const [req] = await unwrap(tx)
      .update(documentRequirements)
      .set({ status: 'waived', waivedBy: input.userId, waivedReason: input.reason, updatedAt: input.now })
      .where(
        tenantWhere(
          tx,
          documentRequirements.tenantId,
          eq(documentRequirements.id, input.requirementId),
          eq(documentRequirements.shipmentId, input.shipmentId),
          eq(documentRequirements.status, 'missing'),
        ),
      )
      .returning({ id: documentRequirements.id, label: documentRequirements.label });
    if (!req) return false;
    await withdrawChases(tx, req.id, input.now, 'not needed', true);
    await unwrap(tx)
      .insert(shipmentEvents)
      .values({
        tenantId: tx.tenantId,
        shipmentId: input.shipmentId,
        kind: 'note',
        title: `${req.label} marked not needed by ${input.userName}`,
        body: input.reason,
        actorType: 'user',
        actorUserId: input.userId,
        occurredAt: input.now,
      });
    await writeAudit(tx, {
      action: 'requirement.waived',
      summary: `${input.userName} marked ${req.label.toLowerCase()} not needed: ${input.reason}`,
      subjectType: 'shipment',
      subjectId: input.shipmentId,
      details: { requirementId: req.id },
    });
    return true;
  });
}
