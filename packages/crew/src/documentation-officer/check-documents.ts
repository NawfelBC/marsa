import { draftLanguage } from '@marsa/core/drafts';
import { createHash } from 'node:crypto';
import { callAi } from '@marsa/ai';
import {
  crossCheck,
  FIELD_LABELS,
  shortType,
  wrongShipment,
  type CrossField,
  type FieldResult,
} from '@marsa/core/crosscheck';
import { documentLabel, sourceFromExtraction, sourceFromShipment } from '@marsa/core/crosscheck-sources';
import { documentDeadline } from '@marsa/core/shipments';
import { aiThresholds } from '@marsa/core/thresholds';
import { fieldsMatchLabel, matchingLabel } from '@marsa/core/step-labels';
import { approvalsRepo, documentsRepo, inboxRepo, shipmentsRepo, tenantsRepo, writeAudit } from '@marsa/db';
import { crewTask, type CrewTask } from '../shared/live';
import { proposeApproval } from '../shared/propose';
import { documentRefs, type DocumentationDeps } from './extract-file';

// The cross-check of a shipment's documents (02 §3.2 steps 7–9): every field compared by code across the
// newest version of each document and the shipment record; one row per field; the shipment flagged when
// something fails; and one correction request drafted for a person to approve. The AI only words the
// email; the values, the suspect document and the suggested value all come from code.

export type CheckOutcome =
  | { kind: 'skipped'; reason: 'not_found' }
  | {
      kind: 'checked';
      fields: number;
      matches: number;
      openFails: number;
      openWarns: number;
      approvalId: string | null;
    };

/** How a value reads in an email and on the screen ("18,040 kg", "42 bundles"). */
export function displayValue(field: CrossField, value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (Array.isArray(value)) return value.map((v) => displayValue(field, v)).join(', ');
  if (typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return String(o.number ?? o.ref ?? JSON.stringify(value));
  }
  if (typeof value === 'number') {
    const n = value.toLocaleString('en-US', { maximumFractionDigits: 3 });
    if (field === 'gross_weight' || field === 'net_weight') return `${n} kg`;
    if (field === 'volume') return `${n} cbm`;
    return n;
  }
  return String(value);
}

export async function checkDocuments(deps: DocumentationDeps, shipmentId: string): Promise<CheckOutcome> {
  const { scope } = deps;
  const shipment = await shipmentsRepo.getShipment(scope, shipmentId);
  if (!shipment) return { kind: 'skipped', reason: 'not_found' };
  const tenant = await tenantsRepo.getTenant(scope);
  const thresholds = aiThresholds((tenant.aiConfig as Record<string, unknown>).thresholds);
  const docs = (await documentsRepo.latestDocuments(scope, shipmentId)).filter((d) => d.extracted);
  const task = await crewTask(
    scope,
    {
      roleKey: 'documentation_officer',
      kind: 'document.check',
      title: `${shipment.ref} · ${docs.length === 1 ? '1 document' : `${docs.length} documents`}`,
      subjectType: 'shipment',
      subjectId: shipmentId,
      href: `/app/shipments/${shipment.ref}`,
    },
    deps.log,
  );
  try {
    return await check(deps, shipment, docs, thresholds, task);
  } catch (error) {
    await task.failed();
    throw error;
  }
}

async function check(
  deps: DocumentationDeps,
  shipment: NonNullable<Awaited<ReturnType<typeof shipmentsRepo.getShipment>>>,
  docs: Awaited<ReturnType<typeof documentsRepo.latestDocuments>>,
  thresholds: ReturnType<typeof aiThresholds>,
  task: CrewTask,
): Promise<CheckOutcome> {
  const { scope } = deps;
  const shipmentId = shipment.id;
  const labels = docs.map((d) => documentLabel(d.docType, d.isDraft));
  const newest = docs.at(-1);
  if (newest)
    await task.step(`Reading ${documentLabel(newest.docType, newest.isDraft)}`, {
      stage: 'read',
      refs: [
        {
          kind: 'record',
          type: 'document',
          id: newest.id,
          label: documentLabel(newest.docType, newest.isDraft),
        },
      ],
    });
  await task.step(matchingLabel([...labels.slice(0, -1), 'the shipment record']), { stage: 'extract' });

  const sources = [
    ...docs.map((d) =>
      sourceFromExtraction({ id: d.id, docType: d.docType, isDraft: d.isDraft, extracted: d.extracted }),
    ),
    sourceFromShipment(shipment),
  ];
  const results: FieldResult[] = crossCheck(sources, deps.rules.documents, thresholds);

  // Edge case 5: a document whose own references point at another shipment.
  const shipmentRefs = [shipment.ref, ...shipment.refsNormalized].map((r) =>
    r.toUpperCase().replace(/[\s\-./]/g, ''),
  );
  for (const d of docs) {
    const refs = documentRefs(d.extracted);
    if (refs.length === 0) continue;
    const hits = await inboxRepo.shipmentsByReferences(scope, refs);
    const others = new Map<string, Array<{ id: string; ref: string }>>();
    for (const [ref, ids] of hits) {
      const rows = await Promise.all(
        ids.filter((id) => id !== shipmentId).map((id) => shipmentsRepo.getShipment(scope, id)),
      );
      others.set(
        ref,
        rows.filter((r) => r !== null).map((r) => ({ id: r.id, ref: r.ref })),
      );
    }
    const wrong = wrongShipment({
      document: { documentId: d.id, docType: d.docType, label: documentLabel(d.docType, d.isDraft) },
      refs,
      shipmentRefs,
      others,
    });
    if (wrong) {
      results.push(wrong);
      break;
    }
  }

  const hadOpenFails = (await documentsRepo.crossCheckRows(scope, shipmentId)).some(
    (r) => r.status === 'open' && r.result === 'fail',
  );
  const saved = await documentsRepo.saveCrossCheck(scope, { shipmentId, results, now: deps.now });
  const rows = await documentsRepo.crossCheckRows(scope, shipmentId);
  const fails = rows.filter((r) => r.status === 'open' && r.result === 'fail');

  const deadline = documentDeadline(shipment, deps.now);
  await documentsRepo.applyMismatchFlag(scope, {
    shipmentId,
    openFails: fails.length,
    blocking: deadline?.blocking ?? false,
    now: deps.now,
    hadOpenFails,
  });

  // One correction request per document to correct, to the party that issued it (review M3): a
  // carrier is never asked to fix the shipper's invoice. A document that seems to belong to another
  // shipment is for a person to relink, not for an email.
  const byTarget = new Map<string, CheckRow[]>();
  for (const f of fails.filter((x) => x.field !== 'shipment_reference')) {
    const target = typeof f.details.suspect === 'string' ? f.details.suspect : await draftAmong(deps, [f]);
    if (target) byTarget.set(target, [...(byTarget.get(target) ?? []), f]);
  }
  const keyOf = (documentId: string, group: CheckRow[]) =>
    `resolve_mismatch:${shipmentId}:${documentId}:${createHash('sha256')
      .update(
        group
          .map((f) => `${f.field}:${String(f.details.fingerprint ?? '')}`)
          .sort()
          .join('|'),
      )
      .digest('hex')
      .slice(0, 16)}`;
  const keys = new Map([...byTarget].map(([documentId, group]) => [documentId, keyOf(documentId, group)]));
  const wanted = new Set(keys.values());
  for (const p of await documentsRepo.pendingMismatchApprovals(scope, shipmentId)) {
    if (wanted.has(p.idempotencyKey)) continue;
    await approvalsCancel(
      deps,
      p.id,
      fails.length === 0 ? 'The documents now agree' : 'The documents changed; a new request replaces it',
    );
  }
  let approvalId: string | null = null;
  for (const [documentId, group] of byTarget) {
    const id = await proposeCorrection(deps, {
      shipment,
      fails: group,
      suspectId: documentId,
      key: keys.get(documentId)!,
      blocking: deadline?.blocking ?? false,
      deadline: deadline?.at ?? null,
    });
    approvalId ??= id;
    await documentsRepo.linkChecksToApproval(
      scope,
      group.map((f) => f.id),
      id,
    );
  }

  for (const field of saved.raised) {
    const row = rows.find((r) => r.field === field);
    if (!row || row.result !== 'fail') continue;
    await documentsRepo.recordCheckEvent(scope, {
      shipmentId,
      kind: 'mismatch_flagged',
      title: `${FIELD_LABELS[field as CrossField] ?? field} mismatch: ${row.message}`,
      approvalId,
      now: deps.now,
    });
  }
  const compared = results.filter((r) => r.field !== 'shipment_reference');
  const matches = compared.filter((r) => r.result === 'pass').length;
  await task.step(fieldsMatchLabel(matches, compared.length), { stage: 'check' });
  const firstFail = fails[0];
  if (firstFail)
    await task.step(
      `${FIELD_LABELS[firstFail.field as CrossField] ?? firstFail.field}: ${firstFail.message}`,
      {
        stage: 'check',
        refs: [{ kind: 'record', type: 'check', id: firstFail.id, label: firstFail.message }],
      },
    );
  await writeAudit(scope, {
    action: 'document.checked',
    summary: `Documentation Officer compared ${docs.length} document${docs.length === 1 ? '' : 's'} on ${shipment.ref}: ${matches} of ${compared.length} fields match`,
    subjectType: 'shipment',
    subjectId: shipmentId,
    details: { fields: compared.length, matches, openFails: fails.length, corrected: saved.corrected },
    feed: true,
  });
  const summary = fieldsMatchLabel(matches, compared.length);
  if (approvalId) {
    await task.step('Correction drafted for the sender', { stage: 'draft' });
    await task.waiting(approvalId, summary);
  } else await task.done(summary);
  return {
    kind: 'checked',
    fields: compared.length,
    matches,
    openFails: fails.length,
    openWarns: saved.openWarns.length,
    approvalId,
  };
}

async function approvalsCancel(deps: DocumentationDeps, id: string, note: string) {
  await approvalsRepo.cancelApproval(deps.scope, id, note, deps.now);
}

type CheckRow = Awaited<ReturnType<typeof documentsRepo.crossCheckRows>>[number];
type StoredValue = { documentId: string | null; docType: string; label: string; value: unknown };

async function draftAmong(deps: DocumentationDeps, fails: CheckRow[]): Promise<string | null> {
  for (const v of fails.flatMap(valuesOf)) {
    if (!v.documentId) continue;
    const doc = await documentsRepo.getDocument(deps.scope, v.documentId);
    if (doc?.isDraft) return doc.id;
  }
  return null;
}

const valuesOf = (row: CheckRow): StoredValue[] =>
  Array.isArray(row.details.values) ? (row.details.values as StoredValue[]) : [];

/** The `resolve_mismatch` approval with the correction email (AI wording, code facts, code fallback). */
async function proposeCorrection(
  deps: DocumentationDeps,
  input: {
    shipment: NonNullable<Awaited<ReturnType<typeof shipmentsRepo.getShipment>>>;
    fails: CheckRow[];
    /** The document to correct: the one the others outvote, or with no majority the draft. */
    suspectId: string;
    key: string;
    blocking: boolean;
    deadline: Date | null;
  },
): Promise<string> {
  const { scope } = deps;
  const { shipment, fails, suspectId } = input;
  // Already drafted (or sent) for these exact mismatches: never ask the AI again (review M8, B54).
  const held = await documentsRepo.approvalForKey(scope, input.key);
  if (held) return held;
  const suspectValue = suspectId ? valuesOf(fails[0]!).find((v) => v.documentId === suspectId) : undefined;
  const suspectDoc = suspectId ? await documentsRepo.getDocument(scope, suspectId) : null;
  const recipient = suspectId
    ? await documentsRepo.correctionRecipient(scope, { documentId: suspectId, shipmentId: shipment.id })
    : null;
  const container = shipment.containers[0]?.number ?? null;
  const reference = container
    ? `container ${container}`
    : shipment.mblNo
      ? `B/L ${shipment.mblNo}`
      : shipment.awbNo
        ? `AWB ${shipment.awbNo}`
        : null;

  const mismatches = fails.map((f) => {
    const field = f.field as CrossField;
    const values = valuesOf(f);
    const majority = f.details.majority;
    const agreeing = values.filter(
      (v) =>
        v.documentId !== suspectId &&
        majority !== null &&
        majority !== undefined &&
        JSON.stringify(v.value) === JSON.stringify(majority),
    );
    return {
      field: FIELD_LABELS[field] ?? field,
      values: values.map((v) => ({ docType: v.label, value: displayValue(field, v.value) })),
      message: f.message,
      suggestedValue: majority === null || majority === undefined ? null : displayValue(field, majority),
      agreeingDocuments: agreeing.map((v) => v.label),
      agreeingIds: agreeing.map((v) => v.documentId).filter((id): id is string => id !== null),
    };
  });
  const docTypeLabel = suspectDoc ? documentLabel(suspectDoc.docType, suspectDoc.isDraft) : 'the document';
  const signature = (await tenantsRepo.getTenant(scope)).name;
  const first = mismatches[0]!;

  let subject = `${shipment.ref}: ${suspectDoc ? shortType(suspectDoc.docType) : 'document'} correction`;
  let body = fallbackBody({
    recipient: recipient?.name ?? null,
    docTypeLabel,
    reference,
    mismatches,
    signature,
  });
  let aiCallId: string | null = null;
  if (suspectDoc && recipient?.email) {
    const drafted = await callAi(deps.ai, {
      ctx: {
        tenantId: scope.tenantId,
        traceId: scope.ctx.traceId,
        crewRoleKey: 'documentation_officer',
        anchor: deps.anchor ?? null,
      },
      promptKey: 'mismatch.draft_correction',
      input: {
        recipient: {
          name: recipient.organizationName ?? recipient.email,
          contactName: recipient.name,
          language: draftLanguage(deps.rules, recipient.language),
        },
        shipmentRef: shipment.ref,
        reference,
        document: { docType: suspectDoc.docType, isDraft: suspectDoc.isDraft },
        mismatches: mismatches.map(({ agreeingIds: _ids, ...m }) => m),
        signature,
      },
      subject: { type: 'shipment', id: shipment.id },
      jobId: deps.jobId,
      memoryScope: { organizationId: recipient.organizationId },
    });
    // The AI only words it; without an answer the code's own wording goes to the person (edge case 13).
    if (drafted.ok) {
      subject = drafted.data.subject;
      body = drafted.data.body;
      aiCallId = drafted.aiCallId;
    }
  }

  const agreeingFiles = await Promise.all(
    [...new Set(mismatches.flatMap((m) => m.agreeingIds))]
      .slice(0, 2)
      .map((id) => documentsRepo.getDocument(scope, id)),
  );
  const attachments = (
    await Promise.all(
      agreeingFiles
        .filter((d) => d !== null)
        .map(async (d) => {
          const f = await documentsRepo.fileForExtraction(scope, d.fileId);
          return f ? { fileId: f.file.id, filename: f.file.filename } : null;
        }),
    )
  ).filter((a) => a !== null);

  const fieldLabel = first.field.toLowerCase();
  const title =
    fails.length === 1
      ? `${first.field} mismatch on ${docTypeLabel.toLowerCase().startsWith('draft') ? 'draft ' : ''}${suspectDoc ? shortType(suspectDoc.docType) : 'documents'}`
      : `${fails.length} mismatches on ${shipment.ref} documents`;
  const summary = [
    container ?? reference,
    first.values
      .map((v) => v.value)
      .filter((v, i, a) => a.indexOf(v) === i)
      .join(' vs '),
  ]
    .filter(Boolean)
    .join(' · ');
  const result = await proposeApproval(
    {
      scope,
      notifier: deps.notifier,
      rules: deps.rules,
      now: deps.now,
      ...(deps.log ? { log: deps.log } : {}),
    },
    {
      crewRoleKey: 'documentation_officer',
      kind: 'resolve_mismatch',
      title,
      summary,
      payload: {
        documentId: suspectId,
        checkIds: fails.map((f) => f.id),
        resolution: 'request_correction',
        message: recipient?.email
          ? {
              channel: 'email',
              fromMailboxId: recipient.mailboxId,
              to: [{ email: recipient.email, name: recipient.name, contactId: null }],
              subject,
              body,
              language: draftLanguage(deps.rules, recipient.language),
              inReplyToMessageId: recipient.messageId,
              attachments,
            }
          : null,
      },
      evidence: {
        promptKey: 'mismatch.draft_correction',
        field: first.field,
        container: container ?? reference,
        values: first.values.map((v) => ({ document: v.docType, value: v.value })),
        suggestedValue: first.suggestedValue,
        agreeingDocuments: first.agreeingDocuments,
        recipient: recipient?.organizationName ?? null,
        ...(recipient?.email ? {} : { missingRecipient: true }),
        ...(suspectValue
          ? { suspectValue: displayValue(first.field as CrossField, suspectValue.value) }
          : {}),
        ...(input.deadline ? { deadline: input.deadline.toISOString() } : {}),
        fieldLabel,
      },
      subjectType: 'document',
      subjectId: suspectId,
      shipmentId: shipment.id,
      organizationId: recipient?.organizationId ?? null,
      idempotencyKey: input.key,
      priorityContext: { blockingDocumentWithin48h: input.blocking, mismatchOrVatIssue: true },
      aiCallId,
      auditSummary: `Documentation Officer drafted a correction request for ${shipment.ref}: ${first.message}`,
    },
  );
  return result.id;
}

/** The code's own wording, used when the AI is unavailable: the same facts, plainly. */
function fallbackBody(input: {
  recipient: string | null;
  docTypeLabel: string;
  reference: string | null;
  mismatches: Array<{
    field: string;
    values: Array<{ docType: string; value: string }>;
    suggestedValue: string | null;
    agreeingDocuments: string[];
  }>;
  signature: string;
}): string {
  const lines = input.mismatches.map((m) =>
    m.suggestedValue
      ? `- ${m.field}: please correct it to ${m.suggestedValue}, as per the ${m.agreeingDocuments.join(' and ').toLowerCase() || 'other documents'} (${m.values.map((v) => `${v.docType}: ${v.value}`).join('; ')}).`
      : `- ${m.field}: the documents differ (${m.values.map((v) => `${v.docType}: ${v.value}`).join('; ')}). Please check and confirm the right value.`,
  );
  return [
    `Dear ${input.recipient ?? 'team'},`,
    '',
    `On the ${input.docTypeLabel.toLowerCase()}${input.reference ? ` for ${input.reference}` : ''}:`,
    ...lines,
    '',
    'Thank you,',
    input.signature,
  ].join('\n');
}
