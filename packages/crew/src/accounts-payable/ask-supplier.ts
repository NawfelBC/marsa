import { draftLanguage } from '@marsa/core/drafts';
import { callAi } from '@marsa/ai';
import { formatMoney } from '@marsa/core/format';
import { organizationsRepo, supplierInvoicesRepo, tenantsRepo } from '@marsa/db';
import { proposeApproval } from '../shared/propose';
import type { PayablesDeps } from './process-invoice';

// "Ask supplier to correct" (02 §2.8, §3.4 step 4): an email to the supplier about a flagged invoice,
// worded by the AI (`invoice.draft_supplier_query`) from the issues code found, with every number
// formatted by code, the invoice attached, and sent only after approval (`send_email`).

export interface QueryIssue {
  kind: string;
  message: string;
  expected: string | null;
  actual: string | null;
}

interface FailedCheck {
  kind: string;
  result: string;
  message: string;
  details: Record<string, unknown>;
}

const num = (v: unknown) => (typeof v === 'number' ? v : null);

/** What to tell the supplier, one issue per failed check, amounts formatted in the invoice currency. */
export function supplierQueryIssues(checks: FailedCheck[], currency: string): QueryIssue[] {
  const fmt = (minor: number | null) =>
    minor === null ? null : formatMoney(minor, currency, { decimals: 'always' });
  return checks
    .filter((c) => c.result === 'fail')
    .map((c) => {
      const d = c.details;
      switch (c.kind) {
        case 'invoice_arithmetic':
          return {
            kind: c.kind,
            message: c.message,
            expected: fmt(num(d.correctTotalMinor)),
            actual: fmt(num(d.printedTotalMinor)),
          };
        case 'invoice_trn':
          return {
            kind: c.kind,
            message: c.message,
            expected: 'Your 15-digit tax registration number (TRN)',
            actual: typeof d.trn === 'string' ? d.trn : 'none printed',
          };
        default:
          return { kind: c.kind, message: c.message, expected: null, actual: null };
      }
    });
}

export type AskSupplierResult =
  | { ok: true; approvalId: string; created: boolean }
  | { ok: false; reason: 'not_found' | 'not_flagged' | 'no_email' };

export async function askSupplierToCorrect(
  deps: PayablesDeps,
  input: { invoiceId: string; requestKey: string },
): Promise<AskSupplierResult> {
  const { scope } = deps;
  const invoice = await supplierInvoicesRepo.getInvoice(scope, input.invoiceId);
  if (!invoice) return { ok: false, reason: 'not_found' };
  const failed = (await supplierInvoicesRepo.checksOf(scope, invoice.id)).filter((c) => c.result === 'fail');
  if (invoice.status !== 'flagged' || failed.length === 0) return { ok: false, reason: 'not_flagged' };
  const supplier = invoice.supplierId
    ? await organizationsRepo.getOrganization(scope, invoice.supplierId)
    : null;
  const source = await supplierInvoicesRepo.sourceOf(scope, invoice.id);
  // The address the invoice came from, else the supplier's first address on file.
  const email = source?.fromAddress ?? supplier?.emails?.[0] ?? null;
  if (!email) return { ok: false, reason: 'no_email' };

  const tenant = await tenantsRepo.getTenant(scope);
  const number = invoice.invoiceNumber ?? 'your invoice';
  const currency = invoice.currency;
  const issues = supplierQueryIssues(failed, currency);
  const total = formatMoney(Number(invoice.totalMinor ?? 0), currency, { decimals: 'always' });
  const language = draftLanguage(deps.rules, supplier?.preferredLanguage);
  let subject = `${number}: please correct the invoice`;
  let body = fallbackBody({
    contact: source?.fromName ?? null,
    number,
    total,
    issues,
    signature: tenant.name,
  });
  let aiCallId: string | null = null;
  const drafted = await callAi(deps.ai, {
    ctx: {
      tenantId: scope.tenantId,
      traceId: scope.ctx.traceId,
      crewRoleKey: 'accounts_payable_officer',
      anchor: deps.anchor ?? null,
    },
    promptKey: 'invoice.draft_supplier_query',
    input: {
      supplier: { name: supplier?.name ?? email, contactName: source?.fromName ?? null, language },
      invoice: { number, date: invoice.invoiceDate, total, currency },
      issues,
      signature: tenant.name,
    },
    subject: { type: 'supplier_invoice', id: invoice.id },
    ...(deps.jobId ? { jobId: deps.jobId } : {}),
    memoryScope: { organizationId: supplier?.id ?? null },
  });
  // The AI only words it; without an answer the code's own wording goes to the person.
  if (drafted.ok) {
    subject = drafted.data.subject;
    body = drafted.data.body;
    aiCallId = drafted.aiCallId;
  }
  const supplierName = supplier?.name ?? email;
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
      kind: 'send_email',
      title: `Ask ${supplierName} to correct ${number}`,
      summary: failed[0]!.message,
      payload: {
        message: {
          channel: 'email',
          fromMailboxId: source?.mailboxId ?? null,
          to: [{ email, name: source?.fromName ?? null, contactId: null }],
          subject,
          body,
          language,
          inReplyToMessageId: source?.messageId ?? null,
          attachments: source?.fileId
            ? [{ fileId: source.fileId, filename: source.filename ?? 'invoice.pdf' }]
            : [],
        },
      },
      evidence: {
        promptKey: 'invoice.draft_supplier_query',
        invoiceNumber: number,
        issues: issues.map((i) => i.message),
      },
      subjectType: 'supplier_invoice',
      subjectId: invoice.id,
      shipmentId: invoice.shipmentId,
      organizationId: supplier?.id ?? null,
      idempotencyKey: `send_email:invoice_query:${invoice.id}:${input.requestKey}`,
      priorityContext: { mismatchOrVatIssue: true },
      aiCallId,
      auditSummary: `Accounts Payable Officer drafted a correction request to ${supplierName} for ${number}`,
    },
  );
  return { ok: true, approvalId: result.id, created: result.created };
}

/** The code's own wording, used when the AI is unavailable: the same facts, plainly. */
function fallbackBody(input: {
  contact: string | null;
  number: string;
  total: string;
  issues: QueryIssue[];
  signature: string;
}): string {
  const lines = input.issues.map((i) => {
    const values = [
      i.expected ? `expected ${i.expected}` : null,
      i.actual ? `invoice shows ${i.actual}` : null,
    ]
      .filter(Boolean)
      .join(', ');
    return `- ${i.message}${values ? ` (${values})` : ''}`;
  });
  return [
    `Dear ${input.contact ?? 'accounts team'},`,
    '',
    `We checked invoice ${input.number} (${input.total}) before payment and found:`,
    ...lines,
    '',
    'Could you send a corrected invoice or a credit note, or let us know if we have misread it?',
    '',
    'Thank you,',
    input.signature,
  ].join('\n');
}
