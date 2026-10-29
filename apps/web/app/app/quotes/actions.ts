'use server';

import { MODES } from '@marsa/core/enums';
import { canRecordQuoteOutcome } from '@marsa/core/roles';
import { reviewCheckin } from '@marsa/crew';
import { organizationsRepo, quotesRepo, salesRepo, shipmentsRepo, tenantsRepo, writeAudit } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { queue } from '@/lib/queue';
import { tracedAction } from '@/lib/request-context';
import { aiRuntime } from '@/lib/ai';
import { businessNow, logger, notifier } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { LOST_REASONS } from './_lib/outcome';

// Quote outcomes recorded by a person (02 §2.9 quote detail): the customer answered by phone or in a
// meeting. "Mark won" links the shipment (the quote's own job, one typed in, or a new booked one);
// "Mark lost" needs a reason, which feeds the Lost card's top reasons.

export interface OutcomeState {
  error: string | null;
  done?: string;
}

const Won = z.object({
  quoteId: z.uuid(),
  optionIndex: z.coerce.number().int().min(0).max(9).nullable(),
  shipmentRef: z
    .string()
    .trim()
    .max(40)
    .transform((v) => v.toUpperCase())
    .nullable(),
});

const Lost = z.object({
  quoteId: z.uuid(),
  reason: z.enum(LOST_REASONS, { message: 'Choose why it was lost' }),
});

const blank = (v: FormDataEntryValue | null) => (v === null || String(v).trim() === '' ? null : String(v));

async function recorder(quoteId: string, formData: FormData) {
  const { user, scope } = await requireAppUser(`/app/quotes/${quoteId}`);
  if (!canRecordQuoteOutcome(user))
    return { denied: 'Only the owner, management or sales can record the outcome.' };
  if (user.operator && formData.get('operatorConfirmed') !== 'true')
    return { denied: `Confirm that you are recording this as ${user.name}.` };
  return { user, scope, now: await businessNow(scope) };
}

const FAILED: Record<'not_found' | 'already_decided' | 'in_progress', string> = {
  not_found: 'This quote no longer exists.',
  already_decided: 'Someone recorded the outcome already. The page now shows it.',
  in_progress: 'This quote is still waiting for approval or partner rates. Decide it there first.',
};

export const markWonAction = tracedAction(
  async (_prev: OutcomeState, formData: FormData): Promise<OutcomeState> => {
    const parsed = Won.safeParse({
      quoteId: formData.get('quoteId'),
      optionIndex: blank(formData.get('optionIndex')),
      shipmentRef: blank(formData.get('shipmentRef')),
    });
    if (!parsed.success) return { error: 'Choose the option the customer took.' };
    const r = await recorder(parsed.data.quoteId, formData);
    if ('denied' in r) return { error: r.denied ?? null };
    const { scope, now } = r;
    const quote = await quotesRepo.getQuoteDetail(scope, parsed.data.quoteId);
    if (!quote) return { error: FAILED.not_found };
    if (parsed.data.optionIndex !== null && parsed.data.optionIndex >= quote.options.length)
      return { error: 'Choose the option the customer took.' };

    // The shipment: the quote's own job, else the one typed in, else a new booking from the quote (made
    // by the repository only if the outcome is recorded).
    let shipmentId = quote.shipmentId;
    if (!shipmentId && parsed.data.shipmentRef) {
      const found = await shipmentsRepo.getShipmentByRef(scope, parsed.data.shipmentRef);
      if (!found)
        return { error: `No shipment ${parsed.data.shipmentRef}. Leave it empty to open a new one.` };
      shipmentId = found.id;
    }
    const result = await quotesRepo.recordOutcome(scope, quote.id, {
      outcome: 'won',
      reason: null,
      selectedOptionIndex: parsed.data.optionIndex,
      shipmentId,
      newShipment:
        !shipmentId && quote.mode
          ? {
              mode: quote.mode,
              direction: quote.direction ?? 'export',
              stage: 'booked',
              customerId: quote.customerId,
              originCode: quote.originCode,
              originName: quote.originName,
              destinationCode: quote.destinationCode,
              destinationName: quote.destinationName,
              bookedAt: now,
            }
          : null,
      now,
    });
    revalidatePath('/app/quotes');
    if (!result.ok) {
      revalidatePath(`/app/quotes/${quote.id}`);
      return { error: FAILED[result.reason] };
    }
    // The outcome card goes once the quote is decided: the page says what happened instead.
    const opened = result.openedRef;
    redirect(`/app/quotes/${quote.id}?marked=won${opened ? `&opened=${encodeURIComponent(opened)}` : ''}`);
  },
);

export const markLostAction = tracedAction(
  async (_prev: OutcomeState, formData: FormData): Promise<OutcomeState> => {
    const parsed = Lost.safeParse({ quoteId: formData.get('quoteId'), reason: formData.get('reason') });
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Choose why it was lost' };
    const r = await recorder(parsed.data.quoteId, formData);
    if ('denied' in r) return { error: r.denied ?? null };
    const result = await quotesRepo.recordOutcome(r.scope, parsed.data.quoteId, {
      outcome: 'lost',
      reason: parsed.data.reason,
      selectedOptionIndex: null,
      shipmentId: null,
      now: r.now,
    });
    revalidatePath('/app/quotes');
    if (!result.ok) {
      revalidatePath(`/app/quotes/${parsed.data.quoteId}`);
      return { error: FAILED[result.reason] };
    }
    redirect(`/app/quotes/${parsed.data.quoteId}?marked=lost`);
  },
);

export interface NewQuoteState {
  error: string | null;
  fieldErrors?: Record<string, string>;
  /** What was typed, so a refused request keeps it (React resets the form after the action). */
  submitted?: Record<string, string>;
}

const NewQuote = z.object({
  requestKey: z.uuid(),
  customerId: z.uuid({ message: 'Choose the customer' }),
  mode: z.enum(MODES, { message: 'Choose the mode' }),
  origin: z.string().trim().min(2, 'Where from?').max(80),
  destination: z.string().trim().min(2, 'Where to?').max(80),
  cargo: z.string().trim().min(3, 'Describe the cargo: pieces, size and weight').max(2000),
  readyDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date')
    .nullable(),
});

const MODE_WORDS: Record<(typeof MODES)[number], string> = {
  air: 'Air freight',
  sea_fcl: 'Sea freight, full container',
  sea_lcl: 'Sea freight, LCL',
  road: 'Road freight',
};

/**
 * "New quote" (02 §2.9): a request typed in by a salesperson goes through the same pipeline as an email,
 * so the Pricing Officer reads it, prices it and drafts the reply for approval.
 */
export const newQuoteAction = tracedAction(
  async (_prev: NewQuoteState, formData: FormData): Promise<NewQuoteState> => {
    const { user, scope } = await requireAppUser('/app/quotes/new');
    if (!canRecordQuoteOutcome(user))
      return { error: 'Only the owner, management or sales can request a quote.' };
    const submitted = Object.fromEntries(
      ['customerId', 'mode', 'origin', 'destination', 'cargo', 'readyDate'].map((k) => [
        k,
        String(formData.get(k) ?? ''),
      ]),
    );
    if (user.operator && formData.get('operatorConfirmed') !== 'true')
      return { error: `Confirm that you are doing this as ${user.name}.`, submitted };
    const parsed = NewQuote.safeParse({
      requestKey: formData.get('requestKey'),
      customerId: formData.get('customerId'),
      mode: formData.get('mode'),
      origin: formData.get('origin') ?? '',
      destination: formData.get('destination') ?? '',
      cargo: formData.get('cargo') ?? '',
      readyDate: blank(formData.get('readyDate')),
    });
    if (!parsed.success) {
      return {
        error: 'Some details are missing.',
        fieldErrors: Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])),
        submitted,
      };
    }
    const f = parsed.data;
    const [customer, tenant, now] = await Promise.all([
      organizationsRepo.getOrganization(scope, f.customerId),
      tenantsRepo.getTenant(scope),
      businessNow(scope),
    ]);
    if (!customer)
      return { error: 'Choose the customer', fieldErrors: { customerId: 'Choose the customer' }, submitted };
    const contacts = await organizationsRepo.listContacts(scope, customer.id);
    const contact = contacts.find((c) => c.isPrimary && c.email) ?? contacts.find((c) => c.email) ?? null;
    const body = [
      `${MODE_WORDS[f.mode]} from ${f.origin} to ${f.destination}.`,
      `Cargo: ${f.cargo}`,
      f.readyDate ? `Ready: ${f.readyDate}.` : null,
      `(Entered by ${user.name})`,
    ]
      .filter(Boolean)
      .join('\n');
    const request = await quotesRepo.createManualRequest(scope, {
      requestKey: f.requestKey,
      organizationId: customer.id,
      contactId: contact?.id ?? null,
      fromName: contact?.name ?? customer.name,
      fromAddress: contact?.email ?? customer.emails[0] ?? null,
      subject: `Rate request: ${f.origin} to ${f.destination}`,
      bodyText: body,
      now,
    });
    if (!request)
      return {
        error: 'Connect a mailbox first (Settings › Connections): the quote goes out from it.',
        submitted,
      };
    // Only the submit that stored the request makes the quote; a second click finds it (it may need a
    // moment while the first one is still writing).
    if (!request.created) {
      for (let i = 0; i < 20; i++) {
        const first = await quotesRepo.quoteForMessage(scope, request.messageId);
        if (first) redirect(`/app/quotes/${first.id}`);
        await new Promise((r) => setTimeout(r, 100));
      }
      redirect('/app/quotes');
    }
    const quote = await quotesRepo.createQuote(scope, {
      customerId: customer.id,
      contactId: contact?.id ?? null,
      requestMessageId: request.messageId,
      requestReceivedAt: now,
      shipmentId: null,
      sourceChannel: 'manual',
      currency: tenant.currency,
      now,
    });
    await queue().send('quote.price', { messageId: request.messageId });
    revalidatePath('/app/quotes');
    redirect(`/app/quotes/${quote.id}`);
  },
);

export const dismissSuggestionAction = tracedAction(
  async (_prev: OutcomeState, formData: FormData): Promise<OutcomeState> => {
    const parsed = z.object({ quoteId: z.uuid() }).safeParse({ quoteId: formData.get('quoteId') });
    if (!parsed.success) return { error: FAILED.not_found };
    const r = await recorder(parsed.data.quoteId, formData);
    if ('denied' in r) return { error: r.denied ?? null };
    await salesRepo.setSuggestedOutcome(r.scope, parsed.data.quoteId, null, r.now);
    await writeAudit(r.scope, {
      action: 'quote.suggestion_dismissed',
      summary: `${r.user.name} said the Sales Coordinator's reading of the reply was not right`,
      subjectType: 'quote',
      subjectId: parsed.data.quoteId,
    });
    revalidatePath(`/app/quotes/${parsed.data.quoteId}`);
    return { error: null, done: 'Dismissed.' };
  },
);

// Check-ins for customers gone quiet (02 §3.8, D8): the Sales Coordinator drafts them on Mondays as
// suggestions; a salesperson puts one up for approval (it then sends from quotes@ like any follow-up)
// or dismisses it, "seasonal" snoozing that customer for 60 days.

const Checkin = z.object({ checkinId: z.uuid() });
const Dismiss = Checkin.extend({ reason: z.enum(['not_now', 'seasonal']) });

const REVIEW_FAILED = {
  not_found: 'This check-in no longer exists.',
  no_contact: 'Add an email address to one of this customer’s contacts first.',
  closed: 'Someone dismissed this check-in already.',
} as const;

async function salesperson(formData: FormData) {
  const { user, scope } = await requireAppUser('/app/quotes/checkins');
  if (!canRecordQuoteOutcome(user)) return { denied: 'Only the owner, management or sales can do this.' };
  if (user.operator && formData.get('operatorConfirmed') !== 'true')
    return { denied: `Confirm that you are deciding this as ${user.name}.` };
  return { user, scope, now: await businessNow(scope) };
}

export const reviewCheckinAction = tracedAction(
  async (_prev: OutcomeState, formData: FormData): Promise<OutcomeState> => {
    const parsed = Checkin.safeParse({ checkinId: formData.get('checkinId') });
    if (!parsed.success) return { error: REVIEW_FAILED.not_found };
    const r = await salesperson(formData);
    if ('denied' in r) return { error: r.denied ?? null };
    const [tenant, rules, mailboxId] = await Promise.all([
      tenantsRepo.getTenant(r.scope),
      tenantsRepo.getRules(r.scope),
      tenantsRepo.mailboxFor(r.scope, 'quotes'),
    ]);
    const result = await reviewCheckin(
      {
        scope: r.scope,
        ai: aiRuntime(),
        notifier: notifier(),
        rules,
        now: r.now,
        timeZone: tenant.timezone,
        log: logger(),
        mailboxId,
      },
      parsed.data.checkinId,
    );
    if (!result.ok) return { error: REVIEW_FAILED[result.reason] };
    revalidatePath('/app/quotes');
    redirect(`/app/approvals/${result.approvalId}`);
  },
);

export const dismissCheckinAction = tracedAction(
  async (_prev: OutcomeState, formData: FormData): Promise<OutcomeState> => {
    const parsed = Dismiss.safeParse({
      checkinId: formData.get('checkinId'),
      reason: formData.get('reason'),
    });
    if (!parsed.success) return { error: 'Choose why.' };
    const r = await salesperson(formData);
    if ('denied' in r) return { error: r.denied ?? null };
    const seasonal = parsed.data.reason === 'seasonal';
    const closed = await salesRepo.closeCheckin(r.scope, parsed.data.checkinId, {
      status: 'dismissed',
      snoozedUntil: seasonal ? new Date(r.now.getTime() + 60 * 86_400_000) : null,
      now: r.now,
    });
    if (!closed) return { error: 'This check-in was already handled.' };
    await writeAudit(r.scope, {
      action: 'checkin.dismissed',
      summary: seasonal
        ? `${r.user.name} dismissed a check-in as seasonal (snoozed 60 days)`
        : `${r.user.name} dismissed a check-in for now`,
      subjectType: 'checkin',
      subjectId: parsed.data.checkinId,
    });
    revalidatePath('/app/quotes');
    redirect('/app/quotes/checkins?dismissed=1');
  },
);

/**
 * "Re-price with today's rates" (02 §2.5.3): a quote whose approval expired before anyone sent it is
 * priced again from its request, as the Pricing Officer first did; rates that expired meanwhile lead to
 * partner rates or a person, as for any request.
 */
export const repriceAction = tracedAction(
  async (_prev: OutcomeState, formData: FormData): Promise<OutcomeState> => {
    const quoteId = z.uuid().safeParse(formData.get('quoteId'));
    if (!quoteId.success) return { error: 'This quote no longer exists.' };
    const r = await recorder(quoteId.data, formData);
    if ('denied' in r) return { error: r.denied ?? null };
    const quote = await quotesRepo.getQuoteDetail(r.scope, quoteId.data);
    if (!quote) return { error: 'This quote no longer exists.' };
    if (quote.status !== 'expired' || quote.sentAt || !quote.requestMessageId)
      return { error: 'Only a quote that expired before it was sent can be priced again.' };
    // An email with several routes is priced for its first route; the others are a person's.
    const [first] = await quotesRepo.quotesForMessage(r.scope, quote.requestMessageId);
    if (first?.id !== quote.id)
      return { error: 'This route came from an email with several routes: price it by hand.' };
    // Back to "pricing" so the job takes it up again; a double click queues one run (singleton key).
    await quotesRepo.setQuoteStatus(r.scope, quote.id, { status: 'pricing', now: r.now });
    await writeAudit(r.scope, {
      action: 'quote.repriced',
      summary: `${r.user.name} asked the Pricing Officer to price ${quote.number} again`,
      subjectType: 'quote',
      subjectId: quote.id,
    });
    await queue().send(
      'quote.price',
      { messageId: quote.requestMessageId },
      { singletonKey: `reprice:${quote.id}`, singletonSeconds: 60 },
    );
    revalidatePath(`/app/quotes/${quote.id}`);
    return { error: null, done: 'The Pricing Officer is pricing it again. The draft comes to Approvals.' };
  },
);
