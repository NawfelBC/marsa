'use server';

import { createHash, randomUUID } from 'node:crypto';
import { prepareBatch } from '@marsa/crew';
import {
  approvalsRepo,
  filesRepo,
  organizationsRepo,
  supplierInvoicesRepo,
  tenantsRepo,
  type TenantDb,
} from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { aiRuntime } from '@/lib/ai';
import { queue } from '@/lib/queue';
import { tracedAction } from '@/lib/request-context';
import { businessNow, logger, notifier, storage } from '@/lib/server';
import { requireAppUser, type CurrentUser } from '@/lib/session';
import { correctedTotal } from './_lib/view';

// The Invoices screen's decisions (02 §2.8). Each is a person's decision on an approval: the engine
// re-checks role, limit and state under a row lock, and only the approval executor posts or sends.

export interface InvoiceActionState {
  error: string | null;
}

async function decider(next: string) {
  const { user, scope } = await requireAppUser(next);
  const [tenant, rules, now] = await Promise.all([
    tenantsRepo.getTenant(scope),
    tenantsRepo.getRules(scope),
    businessNow(scope),
  ]);
  return { user, scope, tenant, rules, now };
}

const approving = (user: CurrentUser) => ({
  id: user.id,
  name: user.name,
  role: user.role,
  approvalLimitMinor: user.approvalLimitMinor,
});

function operatorUnconfirmed(user: CurrentUser, formData: FormData): InvoiceActionState | null {
  return user.operator && formData.get('operatorConfirmed') !== 'true'
    ? { error: `Confirm that you are deciding as ${user.name}.` }
    : null;
}

async function execute(approvalId: string) {
  await queue().send('approval.execute', { approvalId }, { priority: 10 });
}

/** "Post all": today's batch of clean invoices, prepared now if 16:00 has not come yet, and approved. */
export const postAllAction = tracedAction(
  async (_prev: InvoiceActionState, formData: FormData): Promise<InvoiceActionState> => {
    const d = await decider('/app/invoices');
    const unconfirmed = operatorUnconfirmed(d.user, formData);
    if (unconfirmed) return unconfirmed;
    let batch = await supplierInvoicesRepo.pendingBatch(d.scope);
    if (!batch) {
      const prepared = await prepareBatch(
        {
          scope: d.scope,
          ai: aiRuntime(),
          notifier: notifier(),
          storage: storage(),
          rules: d.rules,
          now: d.now,
          log: logger(),
        },
        { timeZone: d.tenant.timezone },
      );
      if (!prepared) return { error: 'No invoice is ready to post.' };
      batch = { id: prepared.approvalId, count: prepared.count, totalMinor: prepared.totalMinor };
    }
    // What the person saw: a batch that changed since (an invoice removed or added) is decided on its page.
    const seen = Number(formData.get('count'));
    if (Number.isFinite(seen) && seen > 0 && seen !== batch.count) redirect(`/app/approvals/${batch.id}`);
    const result = await approvalsRepo.approveApproval(d.scope, {
      id: batch.id,
      user: approving(d.user),
      rules: d.rules,
      now: d.now,
      timeZone: d.tenant.timezone,
      quick: true,
    });
    if (!result.ok) {
      // Above the person's limit or a check to confirm: the approval page explains and decides.
      if (result.code === 'confirm_checks' || result.code === 'not_allowed')
        redirect(`/app/approvals/${batch.id}`);
      return { error: result.message };
    }
    if (result.status === 'approved') await execute(batch.id);
    revalidatePath('/app/invoices');
    redirect(`/app/invoices?posted=${batch.count}`);
  },
);

/** The invoice's own approval (a batch is decided as a whole, on the approval page). */
async function ownApproval(scope: TenantDb, invoiceId: string) {
  const pending = await supplierInvoicesRepo.pendingPostingApproval(scope, invoiceId);
  return pending && !pending.batch ? pending : null;
}

const PostCorrected = z.object({
  invoiceId: z.uuid(),
  note: z.string().trim().min(3, 'Add a short note for the posting memo.').max(300),
});

/** "Post corrected total": posts with the total code computed, the note going into the posting memo. */
export const postCorrectedAction = tracedAction(
  async (_prev: InvoiceActionState, formData: FormData): Promise<InvoiceActionState> => {
    const parsed = PostCorrected.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check the form.' };
    const { invoiceId, note } = parsed.data;
    const self = `/app/invoices/${invoiceId}`;
    const d = await decider(self);
    const unconfirmed = operatorUnconfirmed(d.user, formData);
    if (unconfirmed) return unconfirmed;
    const invoice = await supplierInvoicesRepo.getInvoice(d.scope, invoiceId);
    if (!invoice) return { error: 'This invoice no longer exists.' };
    const totalMinor = correctedTotal(
      await supplierInvoicesRepo.checksOf(d.scope, invoiceId),
      invoice.totalMinor === null ? null : Number(invoice.totalMinor),
    );
    if (totalMinor === null) return { error: 'There is no corrected total for this invoice.' };
    const approval = await ownApproval(d.scope, invoiceId);
    if (!approval) return { error: 'This invoice is no longer waiting for a decision.' };
    const result = await approvalsRepo.approveApproval(d.scope, {
      id: approval.id,
      user: approving(d.user),
      rules: d.rules,
      now: d.now,
      timeZone: d.tenant.timezone,
      editedPayload: { invoiceIds: [invoiceId], corrections: [{ invoiceId, totalMinor, note }] },
      // The person sees the failed check and posts the corrected total because of it.
      checksConfirmed: true,
    });
    if (!result.ok) return { error: result.message };
    if (result.status === 'approved') await execute(approval.id);
    revalidatePath(self);
    redirect(`${self}?corrected=1`);
  },
);

/**
 * "Ask supplier to correct": the invoice's approval is declined (not paid as it is) and the Accounts
 * Payable Officer drafts the email to the supplier, which waits for approval like any other.
 */
export const askSupplierAction = tracedAction(
  async (_prev: InvoiceActionState, formData: FormData): Promise<InvoiceActionState> => {
    const invoiceId = z.uuid().safeParse(formData.get('invoiceId'));
    if (!invoiceId.success) return { error: 'This invoice no longer exists.' };
    const self = `/app/invoices/${invoiceId.data}`;
    const d = await decider(self);
    const unconfirmed = operatorUnconfirmed(d.user, formData);
    if (unconfirmed) return unconfirmed;
    const invoice = await supplierInvoicesRepo.getInvoice(d.scope, invoiceId.data);
    if (!invoice || invoice.status !== 'flagged') return { error: 'This invoice is not waiting for review.' };
    const [source, supplier] = await Promise.all([
      supplierInvoicesRepo.sourceOf(d.scope, invoice.id),
      invoice.supplierId ? organizationsRepo.getOrganization(d.scope, invoice.supplierId) : null,
    ]);
    if (!source?.fromAddress && !supplier?.emails?.[0]) {
      return { error: `Add an email address for ${supplier?.name ?? 'the supplier'} first.` };
    }
    // Only an invoice with something to ask about: one flagged only because it was hard to read is
    // corrected in Marsa, not by the supplier.
    const failed = (await supplierInvoicesRepo.checksOf(d.scope, invoice.id)).some(
      (c) => c.result === 'fail',
    );
    if (!failed)
      return { error: 'Nothing on this invoice failed a check: open it to correct what was misread.' };
    const approval = await ownApproval(d.scope, invoice.id);
    if (approval) {
      const rejected = await approvalsRepo.rejectApproval(d.scope, {
        id: approval.id,
        user: approving(d.user),
        reason: 'other',
        note: 'Asked the supplier to correct the invoice',
        rules: d.rules,
        now: d.now,
        timeZone: d.tenant.timezone,
      });
      if (!rejected.ok) return { error: rejected.message };
    }
    // One email per click: a double click queues the same key, which drafts once.
    const requestKey = String(formData.get('requestKey') ?? '').slice(0, 80) || randomUUID();
    await queue().send(
      'invoice.ask_supplier',
      { invoiceId: invoice.id, requestKey },
      { priority: 10, singletonKey: `ask:${invoice.id}:${requestKey}` },
    );
    revalidatePath(self);
    redirect(`${self}?asked=1`);
  },
);

const ACCEPTED = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/tiff']);
const MAX_BYTES = 25 * 1024 * 1024;

/** A supplier invoice uploaded by hand: stored, then read and checked like one that came by email. */
export const uploadInvoiceAction = tracedAction(
  async (_prev: InvoiceActionState, formData: FormData): Promise<InvoiceActionState> => {
    const { user, scope } = await requireAppUser('/app/invoices');
    const unconfirmed = operatorUnconfirmed(user, formData);
    if (unconfirmed) return unconfirmed;
    const file = formData.get('file');
    if (!(file instanceof File) || file.size === 0) return { error: 'Choose an invoice file.' };
    if (file.size > MAX_BYTES) return { error: `${file.name} is larger than 25 MB.` };
    if (!ACCEPTED.has(file.type)) return { error: 'Upload a PDF or a scan (JPG, PNG, TIFF).' };
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const safeName =
      file.name
        .replace(/[^A-Za-z0-9._-]+/g, '-')
        .replace(/^[-.]+/, '')
        .slice(0, 80) || 'invoice';
    const storageKey = `uploads/${scope.tenantId}/${randomUUID()}/${safeName}`;
    await storage().put(storageKey, bytes, file.type);
    const fileId = await filesRepo.createUpload(scope, {
      storageKey,
      filename: file.name.slice(0, 200),
      mimeType: file.type,
      sizeBytes: file.size,
      sha256,
    });
    await queue().send('invoice.process', { fileId }, { priority: 5 });
    revalidatePath('/app/invoices');
    redirect('/app/invoices?uploaded=1');
  },
);
