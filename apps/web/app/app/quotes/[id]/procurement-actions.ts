'use server';

import { createHash, randomUUID } from 'node:crypto';
import { canRecordQuoteOutcome } from '@marsa/core/roles';
import { approvalsRepo, filesRepo, quotesRepo, rateRequestsRepo, tenantsRepo, writeAudit } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { queue } from '@/lib/queue';
import { tracedAction } from '@/lib/request-context';
import { businessNow, storage } from '@/lib/server';
import { requireAppUser } from '@/lib/session';

// The quote page's rate procurement actions (M15): "Get fresh rates" asks suppliers for any open quote,
// "Add reply" adds an answer that came another way (WhatsApp text or a screenshot), "Use this offer" picks
// another offer than the one recommended. Each queues the crew's job; the page shows the result.

export interface ProcurementState {
  error: string | null;
  done?: string;
}

const OPEN = new Set(['draft', 'needs_rates', 'pending_approval', 'sent']);

async function seller(quoteId: string, formData: FormData) {
  const { user, scope } = await requireAppUser(`/app/quotes/${quoteId}`);
  if (!canRecordQuoteOutcome(user)) return { denied: 'Only the owner, management or sales can do this.' };
  if (user.operator && formData.get('operatorConfirmed') !== 'true')
    return { denied: `Confirm that you are doing this as ${user.name}.` };
  return { user, scope, now: await businessNow(scope) };
}

export const getFreshRatesAction = tracedAction(
  async (_prev: ProcurementState, formData: FormData): Promise<ProcurementState> => {
    const quoteId = z.uuid().safeParse(formData.get('quoteId'));
    if (!quoteId.success) return { error: 'This quote no longer exists.' };
    const r = await seller(quoteId.data, formData);
    if ('denied' in r) return { error: r.denied ?? null };
    const quote = await quotesRepo.getQuoteDetail(r.scope, quoteId.data);
    if (!quote) return { error: 'This quote no longer exists.' };
    if (!OPEN.has(quote.status)) return { error: 'Fresh rates are for quotes still open.' };
    if (!quote.mode || !quote.destinationCode)
      return { error: 'The lane is not known yet: the mode and destination are needed to ask suppliers.' };
    if ((await tenantsRepo.crewMode(r.scope, 'procurement_officer')) !== 'normal')
      return { error: 'The Procurement Officer is not switched on for this company.' };
    const open = await rateRequestsRepo.requestForQuote(r.scope, quote.id);
    if (open && open.status !== 'closed')
      return { error: `Suppliers were already asked (${open.ref}). Their offers come here.` };
    await writeAudit(r.scope, {
      action: 'quote.fresh_rates_asked',
      summary: `${r.user.name} asked for fresh supplier rates for ${quote.number}`,
      subjectType: 'quote',
      subjectId: quote.id,
    });
    await queue().send(
      'rates.request',
      { quoteId: quote.id, why: `Fresh rates asked by ${r.user.name}` },
      { singletonKey: `fresh:${quote.id}`, singletonSeconds: 120 },
    );
    revalidatePath(`/app/quotes/${quote.id}`);
    return { error: null, done: 'The Procurement Officer is drafting the requests. They come to Approvals.' };
  },
);

const ACCEPTED = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
const MAX_BYTES = 10 * 1024 * 1024;

const Reply = z.object({
  quoteId: z.uuid(),
  rateRequestId: z.uuid(),
  partnerId: z.uuid({ message: 'Choose the supplier' }),
  requestKey: z.uuid(),
  text: z.string().trim().max(8_000),
});

export const addReplyAction = tracedAction(
  async (_prev: ProcurementState, formData: FormData): Promise<ProcurementState> => {
    const parsed = Reply.safeParse({
      quoteId: formData.get('quoteId'),
      rateRequestId: formData.get('rateRequestId'),
      partnerId: formData.get('partnerId'),
      requestKey: formData.get('requestKey'),
      text: formData.get('text') ?? '',
    });
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check the reply.' };
    const r = await seller(parsed.data.quoteId, formData);
    if ('denied' in r) return { error: r.denied ?? null };
    const request = await rateRequestsRepo.requestByIdWithQuote(r.scope, parsed.data.rateRequestId);
    if (!request || request.quoteId !== parsed.data.quoteId)
      return { error: 'This rate request no longer exists.' };
    if (request.status === 'drafted') return { error: 'The requests have not gone out yet.' };
    const file = formData.get('screenshot');
    const hasFile = file instanceof File && file.size > 0;
    if (!hasFile && parsed.data.text.length < 10)
      return { error: 'Paste the supplier’s message, or add a screenshot of it.' };
    let fileId: string | null = null;
    if (hasFile) {
      if (file.size > MAX_BYTES) return { error: `${file.name} is larger than 10 MB.` };
      if (!ACCEPTED.has(file.type)) return { error: 'Add a screenshot (PNG or JPG) or a PDF.' };
      const bytes = new Uint8Array(await file.arrayBuffer());
      const safeName =
        file.name
          .replace(/[^A-Za-z0-9._-]+/g, '-')
          .replace(/^[-.]+/, '')
          .slice(0, 80) || 'reply';
      const storageKey = `uploads/${r.scope.tenantId}/${randomUUID()}/${safeName}`;
      await storage().put(storageKey, bytes, file.type);
      fileId = await filesRepo.createUpload(r.scope, {
        storageKey,
        filename: file.name.slice(0, 200),
        mimeType: file.type,
        sizeBytes: file.size,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      });
    }
    const stored = await rateRequestsRepo.createManualReply(r.scope, {
      rateRequestId: request.id,
      partnerId: parsed.data.partnerId,
      requestKey: parsed.data.requestKey,
      text: parsed.data.text,
      fileId,
      via: 'whatsapp',
      now: r.now,
      addedBy: r.user.name,
    });
    if (!stored) return { error: 'That supplier was not asked on this request.' };
    if (stored.created) {
      await writeAudit(r.scope, {
        action: 'rate_reply.added',
        summary: `${r.user.name} added a supplier reply to ${request.ref}`,
        subjectType: 'rate_request',
        subjectId: request.id,
        details: {
          partnerId: parsed.data.partnerId,
          messageId: stored.messageId,
          screenshot: fileId !== null,
        },
      });
      await queue().send(
        'rates.parse_reply',
        {
          messageId: stored.messageId,
          rateRequestId: request.id,
          partnerId: parsed.data.partnerId,
          source: fileId && parsed.data.text.length < 10 ? 'screenshot' : 'pasted',
        },
        { singletonKey: `reply:${stored.messageId}`, singletonSeconds: 300 },
      );
    }
    revalidatePath(`/app/quotes/${parsed.data.quoteId}`);
    return { error: null, done: 'Added. The Procurement Officer is reading it.' };
  },
);

const Use = z.object({ quoteId: z.uuid(), rateRequestId: z.uuid(), responseId: z.uuid() });

export const useOfferAction = tracedAction(
  async (_prev: ProcurementState, formData: FormData): Promise<ProcurementState> => {
    const parsed = Use.safeParse({
      quoteId: formData.get('quoteId'),
      rateRequestId: formData.get('rateRequestId'),
      responseId: formData.get('responseId'),
    });
    if (!parsed.success) return { error: 'Choose an offer.' };
    const r = await seller(parsed.data.quoteId, formData);
    if ('denied' in r) return { error: r.denied ?? null };
    const quote = await quotesRepo.getQuoteDetail(r.scope, parsed.data.quoteId);
    if (!quote) return { error: 'This quote no longer exists.' };
    if (!['needs_rates', 'draft', 'pending_approval'].includes(quote.status))
      return { error: `${quote.number} was already sent: use the better offer for a revised quote.` };
    const request = await rateRequestsRepo.requestByIdWithQuote(r.scope, parsed.data.rateRequestId);
    if (!request || request.quoteId !== quote.id) return { error: 'This rate request no longer exists.' };
    await queue().send(
      'rates.use_offer',
      { rateRequestId: request.id, responseId: parsed.data.responseId, by: r.user.name },
      // A double-click is one job; picking another offer right after is its own.
      {
        singletonKey: `use-offer:${request.id}:${parsed.data.responseId ?? 'recommended'}`,
        singletonSeconds: 30,
      },
    );
    revalidatePath(`/app/quotes/${quote.id}`);
    return { error: null, done: 'The Pricing Officer is pricing the quote from this offer.' };
  },
);

const LEGS = ['origin', 'main', 'destination_clearance', 'destination_delivery'] as const;
const Replan = z.object({ quoteId: z.uuid() });

/**
 * "Change the plan" (M15, B260): which legs to price, the company's own tariff or suppliers for each, all-in
 * from one agent or not. The waiting batch is drafted again; nothing has gone out yet.
 */
export const replanAction = tracedAction(
  async (_prev: ProcurementState, formData: FormData): Promise<ProcurementState> => {
    const parsed = Replan.safeParse({ quoteId: formData.get('quoteId') });
    if (!parsed.success) return { error: 'This quote no longer exists.' };
    const r = await seller(parsed.data.quoteId, formData);
    if ('denied' in r) return { error: r.denied ?? null };
    const open = await rateRequestsRepo.requestForQuote(r.scope, parsed.data.quoteId);
    if (!open || open.status !== 'drafted')
      return { error: 'The requests already went out: the plan stays.' };
    const legs = formData
      .getAll('legs')
      .map(String)
      .filter((l): l is (typeof LEGS)[number] => (LEGS as readonly string[]).includes(l));
    if (legs.length === 0) return { error: 'Keep at least one leg to price.' };
    const ownTariff = formData
      .getAll('ownTariff')
      .map(String)
      .filter((l): l is (typeof LEGS)[number] => (LEGS as readonly string[]).includes(l));
    const bundled = formData.get('bundled') === 'on';
    await queue().send(
      'rates.replan',
      { quoteId: parsed.data.quoteId, by: r.user.name, choice: { legs, ownTariff, bundled } },
      // One job per plan: a double-click is one, a second change right after is its own.
      {
        singletonKey: `replan:${open.id}:${legs.join(',')}:${ownTariff.join(',')}:${bundled}`,
        singletonSeconds: 30,
      },
    );
    revalidatePath(`/app/quotes/${parsed.data.quoteId}`);
    return { error: null, done: 'The Procurement Officer is drafting the requests again from this plan.' };
  },
);

const ChangeContact = z.object({ quoteId: z.uuid(), partnerId: z.uuid(), contactId: z.uuid() });

/**
 * "Change contact" (B271): before the batch is approved, a supplier's request goes to another of its
 * people, or to the one a person picks when no contact fitted the leg. The crew drafts it again for them;
 * nothing is sent until the batch is approved.
 */
export const changeContactAction = tracedAction(
  async (_prev: ProcurementState, formData: FormData): Promise<ProcurementState> => {
    const parsed = ChangeContact.safeParse({
      quoteId: formData.get('quoteId'),
      partnerId: formData.get('partnerId'),
      contactId: formData.get('contactId'),
    });
    if (!parsed.success) return { error: 'Choose a contact.' };
    const r = await seller(parsed.data.quoteId, formData);
    if ('denied' in r) return { error: r.denied ?? null };
    if ((await tenantsRepo.crewMode(r.scope, 'procurement_officer')) !== 'normal')
      return { error: 'The Procurement Officer is not switched on for this company.' };
    const open = await rateRequestsRepo.requestForQuote(r.scope, parsed.data.quoteId);
    if (!open || open.status !== 'drafted') return { error: 'The requests already went out.' };
    const pending = await approvalsRepo.pendingForSubject(r.scope, {
      subjectType: 'rate_request',
      subjectId: open.id,
      kind: 'send_rate_requests',
    });
    if (!pending) return { error: 'The batch is no longer waiting for approval.' };
    await queue().send(
      'rates.change_contact',
      {
        approvalId: pending.id,
        partnerId: parsed.data.partnerId,
        contactId: parsed.data.contactId,
        by: r.user.name,
      },
      // A double-click is one job.
      {
        singletonKey: `change-contact:${pending.id}:${parsed.data.partnerId}:${parsed.data.contactId}`,
        singletonSeconds: 30,
      },
    );
    revalidatePath(`/app/quotes/${parsed.data.quoteId}`);
    return { error: null, done: 'The Procurement Officer is drafting it again for them.' };
  },
);
