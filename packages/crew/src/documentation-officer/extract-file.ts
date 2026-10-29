import { createHash } from 'node:crypto';
import {
  callAi,
  documentConfidence,
  verifyEvidence,
  type AiRuntime,
  type LlmFile,
  type PromptKey,
} from '@marsa/ai';
import { WAITING_FOR_AI_DOCUMENT } from '@marsa/core/copy';
import { COMPARED_TYPES } from '@marsa/core/crosscheck-sources';
import type { DocType } from '@marsa/core/enums';
import { isValidAwbNumber, isValidContainerNumber } from '@marsa/core/refs';
import type { Rules } from '@marsa/core/rules';
import { aiThresholds, type AiThresholds } from '@marsa/core/thresholds';
import { documentsRepo, inboxRepo, shipmentsRepo, tenantsRepo, writeAudit, type TenantDb } from '@marsa/db';
import { preprocessFile, type FileStorage, type Notifier, type PreparedFile } from '@marsa/integrations';
import type { Logger } from '@marsa/observability';
import { proposeApproval } from '../shared/propose';
import { locateFields } from './locate-fields';
import { AiUnavailable } from '../operations-coordinator/process-message';

// The Documentation Officer reads one file (02 §3.2 steps 1–6): preprocessing, the same file sent twice,
// splitting and identifying the documents inside, extraction with evidence, the shipment it belongs to,
// and the requirement it satisfies. Numbers stay as the AI read them, with their evidence; what they
// mean is decided by the cross-check in code.

export interface DocumentationDeps {
  /** Scoped to the tenant, acting as the Documentation Officer. */
  scope: TenantDb;
  ai: AiRuntime;
  notifier: Notifier;
  storage: FileStorage;
  rules: Rules;
  /** The tenant's business "now". */
  now: Date;
  /** The demo anchor's "now", for recorded AI answers (D21). */
  anchor?: Date | null;
  jobId?: string;
  log?: Logger;
}

export type ExtractOutcome =
  | { kind: 'skipped'; reason: 'not_found' }
  | { kind: 'failed'; reason: string; documentId: string; shipmentIds: string[] }
  | { kind: 'duplicate'; documentIds: string[]; shipmentIds: string[] }
  | {
      kind: 'extracted';
      documents: Array<{ id: string; docType: DocType; status: string }>;
      /** Shipments whose document set changed: their cross-check runs next. */
      shipmentIds: string[];
      /** The file holds a supplier invoice: the Accounts Payable Officer reads it (02 §3.4 trigger). */
      supplierInvoice: boolean;
    };

const PROMPT_TYPE: Partial<Record<DocType, string>> = {
  bill_of_lading: 'bill_of_lading',
  sea_waybill: 'bill_of_lading',
  air_waybill: 'air_waybill',
  commercial_invoice: 'commercial_invoice',
  packing_list: 'packing_list',
  certificate_of_origin: 'certificate_of_origin',
  arrival_notice: 'arrival_notice',
  delivery_order: 'delivery_order',
};

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

export async function extractFile(
  deps: DocumentationDeps,
  input: { fileId: string },
): Promise<ExtractOutcome> {
  const { scope } = deps;
  const found = await documentsRepo.fileForExtraction(scope, input.fileId);
  if (!found) return { kind: 'skipped', reason: 'not_found' };
  const { file } = found;
  const tenant = await tenantsRepo.getTenant(scope);
  const thresholds = aiThresholds((tenant.aiConfig as Record<string, unknown>).thresholds);
  const ctx = {
    tenantId: scope.tenantId,
    traceId: scope.ctx.traceId,
    crewRoleKey: 'documentation_officer' as const,
    anchor: deps.anchor ?? null,
  };

  // The rows a previous run made: a retry carries on where it stopped.
  let docs = await documentsRepo.documentsOfFile(scope, file.id);
  const shipmentId = found.messageShipmentId;

  const stored = await deps.storage.get(file.storageKey);
  const prepared = stored
    ? await preprocessFile(stored.bytes)
    : ({ ok: false, error: { reason: 'corrupt', message: 'The file is missing from storage' } } as const);
  if (!prepared.ok) {
    const [row] = docs.length
      ? docs
      : await documentsRepo.createDocuments(scope, {
          fileId: file.id,
          messageId: file.messageId,
          shipmentId,
          segments: [
            {
              docType: 'other',
              docTypeConfidence: null,
              isDraft: false,
              pageStart: null,
              pageEnd: null,
              status: 'failed',
              failureReason: prepared.error.message,
            },
          ],
        });
    await askToResend(deps, {
      fileId: file.id,
      filename: file.filename,
      reason: prepared.error.reason,
      message: prepared.error.message,
      found,
    });
    await writeAudit(scope, {
      action: 'document.failed',
      summary: `Could not read ${file.filename}: ${prepared.error.message}`,
      subjectType: 'document',
      subjectId: row!.id,
      feed: true,
    });
    return { kind: 'failed', reason: prepared.error.reason, documentId: row!.id, shipmentIds: [] };
  }
  const pre = prepared.value;
  if (file.pageCount !== pre.pageCount) await documentsRepo.setPageCount(scope, file.id, pre.pageCount);
  const llmFile: LlmFile = {
    fileId: file.id,
    // What the model reads: the file itself, or the table or text made from it.
    sha256: sha(pre.ai.bytes),
    mimeType: pre.ai.mimeType,
    bytes: async () => pre.ai.bytes,
  };

  if (docs.length === 0) {
    // The same file sent twice (edge case 11): a duplicate version of what was read, no new checks.
    const earlier = await documentsRepo.earlierCopy(scope, { fileId: file.id, sha256: file.sha256 });
    // The same file again on another shipment (or the first copy was never linked) is read again from
    // the first copy's extraction, so this shipment's requirement and check see it (no AI needed).
    const sameShipment = earlier.every((d) => d.shipmentId === shipmentId || shipmentId === null);
    if (earlier.length > 0 && !sameShipment) {
      docs = await documentsRepo.createDocuments(scope, {
        fileId: file.id,
        messageId: file.messageId,
        shipmentId,
        segments: earlier.map((d) => ({
          docType: d.docType,
          docTypeConfidence: d.docTypeConfidence,
          isDraft: d.isDraft,
          pageStart: d.pageStart,
          pageEnd: d.pageEnd,
          status: d.status,
          extracted: d.extracted,
          overallConfidence: d.overallConfidence,
        })),
      });
    } else if (earlier.length > 0) {
      const copies = await documentsRepo.createDocuments(scope, {
        fileId: file.id,
        messageId: file.messageId,
        shipmentId,
        segments: earlier.map((d) => ({
          docType: d.docType,
          docTypeConfidence: d.docTypeConfidence,
          isDraft: d.isDraft,
          pageStart: d.pageStart,
          pageEnd: d.pageEnd,
          status: d.status,
          duplicateOfId: d.id,
          extracted: d.extracted,
          overallConfidence: d.overallConfidence,
        })),
      });
      return { kind: 'duplicate', documentIds: copies.map((c) => c.id), shipmentIds: [] };
    }
    if (docs.length === 0) {
      const identified = await callAi(deps.ai, {
        ctx,
        promptKey: 'document.identify_type',
        input: { filename: file.filename, emailSubject: found.subject ?? null, pageCount: pre.pageCount },
        files: [llmFile],
        subject: { type: 'file', id: file.id },
        jobId: deps.jobId,
        memoryScope: { organizationId: found.organizationId },
      });
      if (!identified.ok) {
        if (identified.error.retryable) throw new AiUnavailable(identified.error.message);
        const [row] = await documentsRepo.createDocuments(scope, {
          fileId: file.id,
          messageId: file.messageId,
          shipmentId,
          segments: [
            {
              docType: 'other',
              docTypeConfidence: null,
              isDraft: false,
              pageStart: 1,
              pageEnd: pre.pageCount,
              status: 'failed',
              failureReason: `Could not tell what the file holds: ${identified.error.message}`,
              aiCallId: identified.aiCallId,
            },
          ],
        });
        return { kind: 'failed', reason: 'ai', documentId: row!.id, shipmentIds: [] };
      }
      docs = await documentsRepo.createDocuments(scope, {
        fileId: file.id,
        messageId: file.messageId,
        shipmentId,
        segments: identified.data.documents.map((d) => {
          const readable = PROMPT_TYPE[d.docType] !== undefined;
          const sure = d.confidence >= thresholds.review;
          return {
            docType: d.docType,
            docTypeConfidence: d.confidence,
            isDraft: d.isDraft,
            pageStart: d.pageStart,
            pageEnd: d.pageEnd,
            // Types without an extraction schema count for their requirement once identified.
            status: !sure ? 'needs_review' : readable ? 'received' : 'extracted',
            aiCallId: identified.aiCallId,
          };
        }),
      });
    }
  }

  const shipment = shipmentId ? await shipmentsRepo.getShipment(scope, shipmentId) : null;
  for (const doc of docs) {
    const waiting = doc.status === 'failed' && doc.failureReason === WAITING_FOR_AI_DOCUMENT;
    if (!PROMPT_TYPE[doc.docType] || !(['received', 'extracting'].includes(doc.status) || waiting)) continue;
    if (!(await documentsRepo.startExtraction(scope, doc.id))) continue;
    await extractOne(deps, {
      doc,
      llmFile,
      pre,
      thresholds,
      ctx,
      subject: found.subject ?? null,
      sender: found.fromAddress ?? null,
      organizationId: found.organizationId,
      expectedRefs: shipment ? [shipment.ref, ...shipment.refsNormalized].slice(0, 20) : [],
    });
    const read = await documentsRepo.getDocument(scope, doc.id);
    if (read?.extracted && stored)
      await locateFields(deps, {
        doc: read,
        pre,
        bytes: stored.bytes,
        llmFile,
        ctx,
        organizationId: found.organizationId,
      });
  }

  // Steps 5–6: the shipment, from the email's link or from the references the documents carry.
  docs = await documentsRepo.documentsOfFile(scope, file.id);
  const shipmentIds = new Set<string>();
  for (const doc of docs) {
    const target = shipmentId ?? (await shipmentFromRefs(scope, doc));
    if (!target) continue;
    const attached = await documentsRepo.attachToShipment(scope, {
      documentId: doc.id,
      shipmentId: target,
      now: deps.now,
    });
    if (!attached.attached) continue;
    // A document whose references belong to another shipment must not lend them to this one (review
    // H4): the cross-check flags it instead.
    if (!(await refsElsewhere(scope, target, doc))) await fillRefs(scope, target, doc, thresholds);
    if (COMPARED_TYPES.includes(doc.docType as (typeof COMPARED_TYPES)[number])) shipmentIds.add(target);
  }
  const read = docs.filter((d) => d.status !== 'failed');
  if (read.length > 0) {
    await writeAudit(scope, {
      action: 'document.extracted',
      summary: `Documentation Officer read ${read.length === 1 ? 'a document' : `${read.length} documents`} from ${file.filename}`,
      subjectType: 'file',
      subjectId: file.id,
      details: { documents: read.map((d) => ({ id: d.id, docType: d.docType, status: d.status })) },
      feed: true,
    });
  }
  return {
    kind: 'extracted',
    documents: docs.map((d) => ({ id: d.id, docType: d.docType, status: d.status })),
    shipmentIds: [...shipmentIds],
    supplierInvoice: docs.some((d) => d.docType === 'supplier_invoice' && d.status !== 'needs_review'),
  };
}

async function extractOne(
  deps: DocumentationDeps,
  input: {
    doc: documentsRepo.DocumentRow;
    llmFile: LlmFile;
    pre: PreparedFile;
    thresholds: AiThresholds;
    ctx: { tenantId: string; traceId: string; crewRoleKey: 'documentation_officer'; anchor: Date | null };
    subject: string | null;
    sender: string | null;
    organizationId: string | null;
    expectedRefs: string[];
  },
) {
  const { doc, pre } = input;
  const start = doc.pageStart ?? 1;
  const end = doc.pageEnd ?? pre.pageCount;
  const promptKey = `document.extract.${PROMPT_TYPE[doc.docType]!}` as Extract<
    PromptKey,
    `document.extract.${string}`
  >;
  const answer = await callAi(deps.ai, {
    ctx: input.ctx,
    promptKey,
    input: {
      docType: doc.docType,
      pageRange: [start, end],
      emailContext: input.subject || input.sender ? { subject: input.subject, sender: input.sender } : null,
      expectedRefs: input.expectedRefs,
    },
    files: [{ ...input.llmFile, pageRange: [start, end] }],
    subject: { type: 'document', id: doc.id },
    jobId: deps.jobId,
    memoryScope: { organizationId: input.organizationId, docType: doc.docType },
  });
  if (!answer.ok) {
    // An outage retries the job (the document stays `extracting`); an unusable answer is final (edge case 13).
    if (answer.error.retryable) throw new AiUnavailable(answer.error.message);
    await documentsRepo.markFailed(
      deps.scope,
      doc.id,
      `Could not read the document: ${answer.error.message}`,
      answer.aiCallId,
    );
    return;
  }
  // Evidence against this document's own pages (06 §8.2); scans and images skip the quote check.
  // A scanned packing list inside a text PDF is a scan too: no usable text, no quote check (review M6).
  const slice = pre.pageTexts ? pre.pageTexts.slice(start - 1, end) : null;
  const pageTexts = slice && slice.every((t) => t.replace(/\s/g, '').length >= 40) ? slice : null;
  const checked = verifyEvidence(doc.docType, answer.data, pageTexts);
  const data = checked.data as Record<string, unknown>;
  const unused = lowFields(data, input.thresholds.review);
  const confidence = Math.min(checked.confidence, documentConfidence(doc.docType, data));
  const draftFlag = (data.isDraft as { value?: unknown } | undefined)?.value;
  await documentsRepo.saveExtraction(deps.scope, doc.id, {
    extracted: data,
    overallConfidence: confidence,
    // A field below the review threshold is not used; a person confirms it (06 §8.3).
    status: unused.length > 0 || confidence < input.thresholds.review ? 'needs_review' : 'extracted',
    aiCallId: answer.aiCallId,
    schemaVersion: 1,
    ...(typeof draftFlag === 'boolean' ? { isDraft: draftFlag } : {}),
    now: deps.now,
  });
}

type Field = { value: unknown; confidence: number };
const isField = (v: unknown): v is Field =>
  Boolean(v) && typeof v === 'object' && 'value' in (v as object) && 'confidence' in (v as object);

/** Paths of fields with a value read below the threshold. */
function lowFields(data: unknown, below: number, path: string[] = []): string[] {
  if (isField(data)) return data.value !== null && data.confidence < below ? [path.join('.')] : [];
  if (Array.isArray(data)) return data.flatMap((d, i) => lowFields(d, below, [...path, String(i)]));
  if (data && typeof data === 'object') {
    return Object.entries(data).flatMap(([k, v]) => lowFields(v, below, [...path, k]));
  }
  return [];
}

const norm = (v: string) => v.toUpperCase().replace(/[\s\-./]/g, '');

/** The references a document carries (B/L, AWB, containers), normalised, valid ones only. */
export function documentRefs(extracted: unknown): string[] {
  const d = (extracted ?? {}) as Record<string, unknown>;
  const value = (f: unknown) => (isField(f) && typeof f.value === 'string' ? norm(f.value) : null);
  const out = new Set<string>();
  const bl = value(d.blNumber);
  if (bl && bl.length >= 6) out.add(bl);
  for (const key of ['awbNumber', 'hawbNumber']) {
    const awb = value(d[key]);
    if (awb && isValidAwbNumber(awb.replace(/\D/g, ''))) out.add(awb.replace(/\D/g, ''));
  }
  const containers = [
    ...(Array.isArray(d.containers) ? d.containers : []).map((c) =>
      isField(c) ? value(c) : value((c as Record<string, unknown>)?.number),
    ),
    ...(Array.isArray(d.containerNumbers) ? d.containerNumbers : []).map(value),
  ];
  for (const c of containers) if (c && isValidContainerNumber(c)) out.add(c);
  return [...out];
}

/** A document that came without a linked email finds its shipment by its own references, when unique. */
async function shipmentFromRefs(scope: TenantDb, doc: documentsRepo.DocumentRow): Promise<string | null> {
  const refs = documentRefs(doc.extracted);
  if (refs.length === 0) return null;
  const hits = await inboxRepo.shipmentsByReferences(scope, refs);
  const ids = new Set([...hits.values()].flat());
  return ids.size === 1 ? [...ids][0]! : null;
}

/** Whether the document's own references point at another shipment of the tenant. */
async function refsElsewhere(
  scope: TenantDb,
  shipmentId: string,
  doc: documentsRepo.DocumentRow,
): Promise<boolean> {
  const refs = documentRefs(doc.extracted);
  if (refs.length === 0) return false;
  const hits = await inboxRepo.shipmentsByReferences(scope, refs);
  return [...hits.values()].flat().some((id) => id !== shipmentId);
}

/** A B/L or AWB number read with confidence fills the shipment's empty reference field. */
async function fillRefs(
  scope: TenantDb,
  shipmentId: string,
  doc: documentsRepo.DocumentRow,
  t: AiThresholds,
) {
  const d = (doc.extracted ?? {}) as Record<string, unknown>;
  const sure = (f: unknown) =>
    isField(f) && typeof f.value === 'string' && f.confidence >= t.accepted ? f.value : null;
  const mblNo = doc.docType === 'bill_of_lading' || doc.docType === 'sea_waybill' ? sure(d.blNumber) : null;
  const awbNo = doc.docType === 'air_waybill' ? sure(d.awbNumber) : null;
  if (mblNo || awbNo) await documentsRepo.fillShipmentRefs(scope, { shipmentId, mblNo, awbNo });
}

/**
 * A file that cannot be read (password, damage, unknown format; edge case 10) gets a short request to
 * the sender to send it again, drafted by code, for a person to approve.
 */
async function askToResend(
  deps: DocumentationDeps,
  input: {
    fileId: string;
    filename: string;
    reason: string;
    message: string;
    found: NonNullable<Awaited<ReturnType<typeof documentsRepo.fileForExtraction>>>;
  },
) {
  const ask: Record<string, string> = {
    encrypted: 'Could you please send it again without a password?',
    corrupt: 'It seems damaged. Could you please send it again?',
    too_large: 'Could you please send it again smaller than 25 MB, or in parts?',
    too_many_pages: 'Could you please send it again split into files of at most 60 pages?',
    unsupported: 'Could you please send it again as a PDF?',
    empty: 'It arrived empty. Could you please send it again?',
  };
  const to = input.found.fromAddress;
  if (!to || !input.found.file.messageId) return;
  const subject = input.found.subject?.trim();
  const reason = `${input.message.charAt(0).toLowerCase()}${input.message.slice(1)}`;
  // A file sent on WhatsApp is asked for again on WhatsApp, to the same number.
  const message =
    input.found.file.source === 'whatsapp'
      ? {
          channel: 'whatsapp' as const,
          to,
          body: `Hello, we could not open ${input.filename} (${reason}). ${ask[input.reason] ?? ask.corrupt}`,
        }
      : {
          channel: 'email' as const,
          to: [{ email: to, name: null, contactId: null }],
          subject: subject ? `Re: ${subject.replace(/^re:\s*/i, '')}` : `Please resend ${input.filename}`,
          body: `Hello,\n\nThank you for your email. We could not open the attachment ${input.filename} (${reason}). ${ask[input.reason] ?? ask.corrupt}\n\nThank you.`,
          inReplyToMessageId: input.found.file.messageId,
        };
  await proposeApproval(
    {
      scope: deps.scope,
      notifier: deps.notifier,
      rules: deps.rules,
      now: deps.now,
      ...(deps.log ? { log: deps.log } : {}),
    },
    {
      crewRoleKey: 'documentation_officer',
      kind: message.channel === 'whatsapp' ? 'send_whatsapp' : 'send_email',
      title: `Ask the sender to resend ${input.filename}`,
      summary: input.message,
      payload: { message },
      subjectType: 'file',
      subjectId: input.fileId,
      shipmentId: input.found.messageShipmentId,
      organizationId: input.found.organizationId,
      idempotencyKey: `resend_file:${input.fileId}`,
    },
  );
}
