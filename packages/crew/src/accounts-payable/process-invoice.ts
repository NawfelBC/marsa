import { createHash } from 'node:crypto';
import { callAi, invoiceConfidence, verifyEvidence, type AiRuntime, type LlmFile } from '@marsa/ai';
import { currencyExponent, formatMoney } from '@marsa/core/format';
import {
  checkInvoice,
  invoiceStatus,
  moneyAtStake,
  normalizeInvoiceNumber,
  normalizeTrn,
  toBase,
  type InvoiceCheck,
  type InvoiceInput,
} from '@marsa/core/invoices';
import { emailDomain, normalizeOrganizationName } from '@marsa/core/names';
import { normalizeDigits, normalizeRefKey } from '@marsa/core/ref-extract';
import type { Rules } from '@marsa/core/rules';
import { aiThresholds } from '@marsa/core/thresholds';
import {
  approvalsRepo,
  documentsRepo,
  inboxRepo,
  organizationsRepo,
  supplierInvoicesRepo,
  tenantsRepo,
  writeAudit,
  type TenantDb,
} from '@marsa/db';
import { preprocessFile, type FileStorage, type Notifier } from '@marsa/integrations';
import type { Logger } from '@marsa/observability';
import { AiUnavailable } from '../operations-coordinator/process-message';
import { proposeApproval } from '../shared/propose';

// The Accounts Payable Officer reads one supplier invoice (02 §3.4 steps 1–4): extraction with evidence,
// the supplier and the shipment, charge codes for the VAT check, every check in code, and the status. A
// flagged invoice gets its own approval; clean ones wait for the day's batch (D8). Nothing is posted here.

export interface PayablesDeps {
  scope: TenantDb;
  ai: AiRuntime;
  notifier: Notifier;
  storage: FileStorage;
  rules: Rules;
  now: Date;
  anchor?: Date | null;
  jobId?: string;
  log?: Logger;
}

export type InvoiceOutcome =
  | { kind: 'skipped'; reason: 'not_found' | 'done' }
  | { kind: 'unreadable'; invoiceId: string; reason: string }
  | { kind: 'checked'; invoiceId: string; status: string; approvalId: string | null; checks: InvoiceCheck[] };

type Field = { value: unknown; confidence: number };
const value = <T>(f: unknown): T | null => {
  const v = (f as Field | undefined)?.value;
  return v === undefined ? null : (v as T | null);
};
const toMinor = (n: number | null, currency: string) =>
  n === null ? null : Math.round(n * 10 ** currencyExponent(currency));
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const isoDate = (v: unknown) => {
  const d = typeof v === 'string' ? normalizeDigits(v).trim() : null;
  return d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
};

const ISSUE_TITLES: Record<string, string> = {
  invoice_arithmetic: "Total doesn't match lines",
  invoice_vat: 'VAT check failed',
  invoice_trn: 'VAT check: tax number missing',
  invoice_duplicate: 'Possible duplicate invoice',
  invoice_vs_expected_cost: 'Above the quoted cost',
};

export async function processInvoiceFile(
  deps: PayablesDeps,
  input: { fileId: string },
): Promise<InvoiceOutcome> {
  const { scope } = deps;
  const existing = await supplierInvoicesRepo.byFile(scope, input.fileId);
  if (existing && existing.status !== 'checking') {
    // A run that stopped between flagging and proposing (a crash, a deploy) leaves an invoice flagged with
    // no approval at all: the retry proposes it. A decided approval is never re-proposed.
    if (
      existing.status === 'flagged' &&
      !(await supplierInvoicesRepo.approvalEverProposed(scope, `post_supplier_invoice:${existing.id}`))
    ) {
      const rows = await supplierInvoicesRepo.checksOf(scope, existing.id);
      const supplier = existing.supplierId
        ? await organizationsRepo.getOrganization(scope, existing.supplierId)
        : null;
      await proposeFlagged(deps, {
        invoiceId: existing.id,
        checks: rows.map((r) => ({ kind: r.kind, result: r.result, message: r.message, details: r.details })),
        supplierId: existing.supplierId,
        supplierName: supplier?.name ?? 'Unknown supplier',
        invoiceNumber: existing.invoiceNumber,
        currency: existing.currency,
        totalMinor: existing.totalMinor === null ? null : Number(existing.totalMinor),
        shipmentId: existing.shipmentId,
      });
    }
    return { kind: 'skipped', reason: 'done' };
  }
  const found = await documentsRepo.fileForExtraction(scope, input.fileId);
  if (!found) return { kind: 'skipped', reason: 'not_found' };
  const { file } = found;
  const tenant = await tenantsRepo.getTenant(scope);
  const thresholds = aiThresholds((tenant.aiConfig as Record<string, unknown>).thresholds);
  const domain = found.fromAddress ? emailDomain(found.fromAddress) : null;

  const stored = await deps.storage.get(file.storageKey);
  const prepared = stored ? await preprocessFile(stored.bytes) : null;
  if (!prepared?.ok) {
    const reason = prepared ? prepared.error.message : 'The file is missing from storage';
    const { id } = await supplierInvoicesRepo.createFromFile(scope, emptyRecord(file.id, deps.now));
    await supplierInvoicesRepo.saveChecks(scope, {
      invoiceId: id,
      checks: [],
      status: 'rejected',
      rejectedReason: reason,
      now: deps.now,
    });
    return { kind: 'unreadable', invoiceId: id, reason };
  }
  const pre = prepared.value;
  const llmFile: LlmFile = {
    fileId: file.id,
    sha256: sha(pre.ai.bytes),
    mimeType: pre.ai.mimeType,
    bytes: async () => pre.ai.bytes,
  };
  const ctx = {
    tenantId: scope.tenantId,
    traceId: scope.ctx.traceId,
    crewRoleKey: 'accounts_payable_officer' as const,
    anchor: deps.anchor ?? null,
  };
  // The model sees short ids ("s1"), never database ids: the prompt input stays the same from one
  // tenant to the next (recorded answers replay) and an invented id cannot match anything.
  const known = await supplierInvoicesRepo.knownSuppliers(scope, domain);
  const candidates = known.map((k, i) => ({ id: `s${i + 1}`, name: k.name, trn: k.trn }));
  const answer = await callAi(deps.ai, {
    ctx,
    promptKey: 'invoice.extract',
    input: {
      emailContext:
        found.subject || found.fromAddress
          ? { subject: found.subject ?? null, sender: found.fromAddress ?? null }
          : null,
      knownSuppliers: candidates,
    },
    files: [llmFile],
    subject: { type: 'file', id: file.id },
    jobId: deps.jobId,
    memoryScope: { organizationId: found.organizationId },
  });
  if (!answer.ok) {
    if (answer.error.retryable) throw new AiUnavailable(answer.error.message);
    const { id } = await supplierInvoicesRepo.createFromFile(scope, {
      ...emptyRecord(file.id, deps.now),
      aiCallId: answer.aiCallId,
    });
    const reason = `The invoice could not be read: ${answer.error.message}`;
    await supplierInvoicesRepo.saveChecks(scope, {
      invoiceId: id,
      checks: [],
      status: 'rejected',
      rejectedReason: reason,
      now: deps.now,
    });
    return { kind: 'unreadable', invoiceId: id, reason };
  }
  // Evidence against the text layer (06 §8.2); scans skip the quote check.
  const verified = verifyEvidence(
    'supplier_invoice',
    answer.data,
    pre.pageTexts?.every((t) => t.replace(/\s/g, '').length >= 40) ? pre.pageTexts : null,
  );
  const data = verified.data as Record<string, unknown>;
  const confidence = invoiceConfidence(data);
  const currency = (value<string>(data.currency) ?? 'AED').toUpperCase().slice(0, 3);
  const trn = normalizeTrn(value<string>(data.supplierTrn));
  const name = value<string>(data.supplierName);
  const supplier = await supplierInvoicesRepo.findSupplier(scope, {
    trn,
    nameNormalized: name ? normalizeOrganizationName(name) : null,
    emailDomain: domain,
    aiMatchedId:
      typeof data.matchedSupplierId === 'string'
        ? (known[candidates.findIndex((c) => c.id === data.matchedSupplierId)]?.id ?? null)
        : null,
  });

  // The shipment: the email's link first, else the references printed on the invoice (unique match).
  const rawLines = Array.isArray(data.lines) ? (data.lines as Array<Record<string, unknown>>) : [];
  const refs = [
    ...(Array.isArray(data.shipmentReferences)
      ? (data.shipmentReferences as Array<{ value: unknown }>)
      : []
    ).map((r) => value<string>(r.value)),
    ...rawLines.flatMap((l) =>
      Array.isArray(l.shipmentRefs) ? (l.shipmentRefs as unknown[]).map((r) => value<string>(r)) : [],
    ),
  ]
    .filter((r): r is string => typeof r === 'string' && r.length > 3)
    .map(normalizeRefKey);
  let shipmentId = found.messageShipmentId;
  if (!shipmentId && refs.length) {
    const hits = new Set<string>([...(await inboxRepo.shipmentsByReferences(scope, refs)).values()].flat());
    if (hits.size === 1) shipmentId = [...hits][0]!;
  }

  const codes = await chargeCodesFor(
    deps,
    ctx,
    supplier?.id ?? null,
    rawLines.map((l) => value<string>(l.description) ?? ''),
  );
  const lines = rawLines.map((l, i) => ({
    description: value<string>(l.description) ?? '',
    // A lump-sum line prints no quantity or rate: kept as unknown, never as 1 × 0.
    qty: value<number>(l.quantity),
    unitPriceMinor: toMinor(value<number>(l.unitPrice), currency),
    amountMinor: toMinor(value<number>(l.amount), currency) ?? 0,
    vatRate: value<number>(l.vatRate),
    vatMinor: toMinor(value<number>(l.vatAmount), currency),
    chargeCode: codes[i] ?? null,
  }));
  const documentKind = (value<string>(data.documentKind) ?? 'invoice') as InvoiceInput['documentKind'];
  const invoiceNumber = value<string>(data.invoiceNumber);
  const invoiceDate = isoDate(value(data.invoiceDate));
  const expected = shipmentId ? await supplierInvoicesRepo.expectedCost(scope, shipmentId) : null;
  const record = {
    fileId: file.id,
    documentId: null,
    supplierId: supplier?.id ?? null,
    shipmentId,
    quoteId: expected?.quoteId ?? null,
    invoiceNumber,
    invoiceNumberNormalized: normalizeInvoiceNumber(invoiceNumber),
    invoiceDate,
    dueDate: isoDate(value(data.dueDate)),
    currency,
    subtotalMinor: toMinor(value<number>(data.subtotal), currency),
    vatMinor: toMinor(value<number>(data.vatTotal), currency),
    totalMinor: toMinor(value<number>(data.total), currency),
    lines: lines.map((l) => ({ ...l, shipmentRef: null })),
    supplierTrn: trn,
    documentKind,
    extracted: data,
    aiCallId: answer.aiCallId,
    receivedAt: file.createdAt,
  };
  const { id: invoiceId } = await supplierInvoicesRepo.createFromFile(scope, record);

  const invoice: InvoiceInput = {
    supplier: {
      id: supplier?.id ?? null,
      country: supplier?.country ?? (trn ? 'AE' : null),
      trn: supplier?.trn ?? null,
      usualCurrency: supplier?.usualCurrency ?? null,
    },
    trn,
    invoiceNumber,
    invoiceDate,
    currency,
    documentKind,
    isTaxInvoice: value<boolean>(data.isTaxInvoice) === true,
    lines: lines.map((l) => ({
      description: l.description,
      quantity: l.qty,
      unitPriceMinor: l.unitPriceMinor,
      amountMinor: l.amountMinor,
      vatRate: l.vatRate,
      vatMinor: l.vatMinor,
      chargeCode: l.chargeCode,
    })),
    subtotalMinor: record.subtotalMinor,
    vatMinor: record.vatMinor,
    totalMinor: record.totalMinor,
    fileSha256: file.sha256,
  };
  // A corrected copy of a flagged invoice replaces it instead of being flagged as its duplicate.
  if (supplier?.id && record.invoiceNumberNormalized) {
    const replaced = await supplierInvoicesRepo.supersedeFlagged(scope, {
      supplierId: supplier.id,
      invoiceNumberNormalized: record.invoiceNumberNormalized,
      keepId: invoiceId,
      fileSha256: file.sha256,
      now: deps.now,
    });
    for (const id of replaced) {
      const pending = await supplierInvoicesRepo.pendingPostingApproval(scope, id);
      if (pending && !pending.batch) {
        await approvalsRepo.cancelApproval(scope, pending.id, 'a corrected copy arrived', deps.now);
      }
    }
  }
  const since = new Date(
    (invoiceDate ? Date.parse(invoiceDate) : deps.now.getTime()) -
      deps.rules.invoices.duplicateWindowDays * 86_400_000,
  )
    .toISOString()
    .slice(0, 10);
  const earlier = await supplierInvoicesRepo.earlierInvoices(scope, {
    supplierId: supplier?.id ?? null,
    excludeId: invoiceId,
    since,
    fileSha256: file.sha256,
  });
  const checks = checkInvoice({ invoice, earlier, expected: expected?.lines ?? null, rules: deps.rules });
  // A value read too unclearly to use (06 §8.3) means a person looks at it before anything is posted.
  const status =
    confidence < thresholds.review && documentKind !== 'proforma'
      ? 'flagged'
      : invoiceStatus(invoice, checks);
  const rows = await supplierInvoicesRepo.saveChecks(scope, {
    invoiceId,
    checks,
    status,
    rejectedReason: documentKind === 'proforma' ? 'Proforma invoice: not for payment' : null,
    now: deps.now,
  });

  const approvalId =
    status === 'flagged'
      ? await proposeFlagged(deps, {
          invoiceId,
          checks,
          supplierId: supplier?.id ?? null,
          supplierName: supplier?.name ?? name ?? 'Unknown supplier',
          invoiceNumber,
          currency,
          totalMinor: record.totalMinor,
          shipmentId,
        })
      : null;
  await writeAudit(scope, {
    action: 'invoice.checked',
    summary: `Accounts Payable Officer checked ${supplier?.name ?? name ?? 'a supplier'} ${invoiceNumber ?? ''} line by line: ${status === 'flagged' ? 'flagged' : status === 'rejected' ? 'not for payment' : 'ready to post'}`,
    subjectType: 'supplier_invoice',
    subjectId: invoiceId,
    details: { checks: rows.map((r) => ({ kind: r.kind, result: r.result })), confidence },
    feed: true,
  });
  return { kind: 'checked', invoiceId, status, approvalId, checks };
}

/** A flagged invoice's own approval (D8): one per invoice, keyed by it; amounts in the base currency. */
async function proposeFlagged(
  deps: PayablesDeps,
  input: {
    invoiceId: string;
    checks: Array<
      | Pick<InvoiceCheck, 'kind' | 'result' | 'message' | 'details'>
      | { kind: string; result: string; message: string; details: Record<string, unknown> }
    >;
    supplierId: string | null;
    supplierName: string;
    invoiceNumber: string | null;
    currency: string;
    totalMinor: number | null;
    shipmentId: string | null;
  },
): Promise<string> {
  const { scope } = deps;
  const first = input.checks.find((c) => c.result === 'fail');
  const { flaggedMinor, vatAtRiskMinor } = moneyAtStake(
    input.checks.map((c) => ({ result: c.result as InvoiceCheck['result'], details: c.details })),
  );
  const fx = deps.rules.invoices.fx;
  const result = await proposeApproval(
    {
      scope,
      notifier: deps.notifier,
      rules: deps.rules,
      now: deps.now,
      ...(deps.log ? { log: deps.log } : {}),
    },
    {
      crewRoleKey: 'accounts_payable_officer',
      kind: 'post_supplier_invoice',
      title: first ? (ISSUE_TITLES[first.kind] ?? first.message) : "Couldn't read the invoice clearly",
      summary:
        first?.kind === 'invoice_arithmetic' && typeof first.details.differenceMinor === 'number'
          ? `${input.supplierName} · ${formatMoney(Math.abs(first.details.differenceMinor), input.currency)} gap`
          : `${input.supplierName} · ${input.invoiceNumber ?? 'no number'}`,
      payload: { invoiceIds: [input.invoiceId] },
      evidence: {
        invoiceNumber: input.invoiceNumber,
        issue: first?.kind ?? 'unclear',
        message: first?.message ?? null,
        flaggedMinor,
        vatAtRiskMinor,
      },
      subjectType: 'supplier_invoice',
      subjectId: input.invoiceId,
      shipmentId: input.shipmentId,
      organizationId: input.supplierId,
      // Approval limits are in the base currency: a USD 10,000 bill is AED 36,725 to decide.
      amountMinor: input.totalMinor === null ? null : toBase(input.totalMinor, input.currency, fx),
      currency: fx.base,
      idempotencyKey: `post_supplier_invoice:${input.invoiceId}`,
      priorityContext: {
        mismatchOrVatIssue: first?.kind === 'invoice_vat' || first?.kind === 'invoice_trn',
      },
      auditSummary: `Accounts Payable Officer flagged ${input.supplierName} ${input.invoiceNumber ?? ''}: ${first?.message ?? 'unclear values'}`,
    },
  );
  return result.id;
}

function emptyRecord(fileId: string, now: Date): supplierInvoicesRepo.InvoiceRecord {
  return {
    fileId,
    documentId: null,
    supplierId: null,
    shipmentId: null,
    quoteId: null,
    invoiceNumber: null,
    invoiceNumberNormalized: '',
    invoiceDate: null,
    dueDate: null,
    currency: 'AED',
    subtotalMinor: null,
    vatMinor: null,
    totalMinor: null,
    lines: [],
    supplierTrn: null,
    documentKind: 'invoice',
    extracted: null,
    aiCallId: null,
    receivedAt: now,
  };
}

const normDescription = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/**
 * Charge codes for the lines (02 §3.4): the supplier's cached mappings first; the AI maps only new
 * descriptions, among the tenant's codes; confident answers join the cache. Without an answer a line has
 * no code and its VAT category is not checked.
 */
async function chargeCodesFor(
  deps: PayablesDeps,
  ctx: { tenantId: string; traceId: string; crewRoleKey: 'accounts_payable_officer'; anchor: Date | null },
  organizationId: string | null,
  descriptions: string[],
): Promise<Array<string | null>> {
  if (descriptions.length === 0) return [];
  const table = deps.rules.invoices.chargeCodes;
  const cache = new Map(
    (await supplierInvoicesRepo.cachedChargeCodes(deps.scope, organizationId)).map((c) => [
      c.normalizedDescription,
      c.chargeCode,
    ]),
  );
  const out: Array<string | null> = descriptions.map((d) => cache.get(normDescription(d)) ?? null);
  const missing = descriptions
    .map((d, index) => ({ index, description: d }))
    .filter((l) => out[l.index] === null && l.description);
  if (missing.length === 0) return out;
  const answer = await callAi(deps.ai, {
    ctx,
    promptKey: 'invoice.map_charge_codes',
    input: {
      source: 'supplier_invoice',
      lines: missing.slice(0, 60),
      chargeCodes: table.map((c) => ({
        code: c.code,
        name: c.name,
        vatCategory: c.vatCategory,
        aliases: c.aliases,
      })),
      cachedMappings: [...cache]
        .slice(0, 50)
        .map(([normalizedDescription, chargeCode]) => ({ normalizedDescription, chargeCode })),
    },
    jobId: deps.jobId,
    memoryScope: { organizationId },
  });
  if (!answer.ok) {
    if (answer.error.retryable) throw new AiUnavailable(answer.error.message);
    return out;
  }
  const categories = new Map(table.map((c) => [c.code, c.vatCategory]));
  const learned: Array<{
    normalizedDescription: string;
    chargeCode: string;
    vatCategory: 'standard' | 'zero' | 'exempt' | 'out_of_scope';
    confidence: number;
  }> = [];
  for (const l of answer.data.lines) {
    if (l.chargeCode === null || l.confidence < 0.7) continue;
    out[l.index] = l.chargeCode;
    learned.push({
      normalizedDescription: normDescription(descriptions[l.index]!),
      chargeCode: l.chargeCode,
      vatCategory: categories.get(l.chargeCode)!,
      confidence: l.confidence,
    });
  }
  await supplierInvoicesRepo.saveChargeCodes(deps.scope, { organizationId, mappings: learned });
  return out;
}
