'use server';

import { createHash, randomUUID } from 'node:crypto';
import { MODES } from '@marsa/core/enums';
import { isRoleInPackage } from '@marsa/core/crew';
import { canWorkTenders } from '@marsa/core/roles';
import { mappingProblems } from '@marsa/core/tender';
import { zonedTime } from '@marsa/core/time';
import { buildOutput, prepareSubmission, sendGapsToPartners, type TenderDeps } from '@marsa/crew';
import { filesRepo, inboxRepo, organizationsRepo, tenantsRepo, tendersRepo, type TenantDb } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { aiRuntime } from '@/lib/ai';
import { queue } from '@/lib/queue';
import { tracedAction } from '@/lib/request-context';
import { businessNow, logger, notifier, storage } from '@/lib/server';
import { requireAppUser, type CurrentUser } from '@/lib/session';
import { mappingFromChoice } from './_lib/view';

// The Tender Analyst's screens (02 §3.12 UI): a person uploads the customer's file, confirms the columns
// and the margin strategy, edits prices, sends the gaps to partners and prepares the submission. Parsing
// and pricing run in the worker; the submission is an approval a manager decides.

export interface TenderActionState {
  error: string | null;
  done?: string;
}

const MAX_BYTES = 15 * 1024 * 1024;

async function worker(next: string, formData: FormData) {
  const { user, scope } = await requireAppUser(next);
  if (!canWorkTenders(user))
    return { denied: 'Only the owner, managers and sales can work on tenders.' } as const;
  if (user.operator && formData.get('operatorConfirmed') !== 'true')
    return { denied: `Confirm that you are acting as ${user.name}.` } as const;
  const [tenant, mode] = await Promise.all([
    tenantsRepo.getTenant(scope),
    tenantsRepo.crewMode(scope, 'tender_analyst'),
  ]);
  // A tender started without a working Tender Analyst would wait for ever.
  if (!isRoleInPackage('tender_analyst', tenant.package) || mode === null || mode === 'off')
    return { denied: 'The Tender Analyst is not working for your company.' } as const;
  return { user, scope, now: await businessNow(scope) } as const;
}

async function crewDeps(scope: TenantDb, now: Date): Promise<TenderDeps> {
  const [rules, tenant] = await Promise.all([tenantsRepo.getRules(scope), tenantsRepo.getTenant(scope)]);
  return {
    scope,
    ai: aiRuntime(),
    notifier: notifier(),
    storage: storage(),
    rules,
    now,
    timeZone: tenant.timezone,
    log: logger(),
  };
}

const Upload = z.object({
  name: z.string().trim().min(1, 'Give the tender a name').max(160),
  customerId: z.uuid().nullable(),
  deadline: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
});

export const uploadTenderAction = tracedAction(
  async (_prev: TenderActionState, formData: FormData): Promise<TenderActionState> => {
    const w = await worker('/app/tenders', formData);
    if ('denied' in w) return { error: w.denied ?? null };
    const parsed = Upload.safeParse({
      name: formData.get('name'),
      customerId: formData.get('customerId') || null,
      deadline: formData.get('deadline') || null,
    });
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check the form' };
    const file = formData.get('file');
    if (!(file instanceof File) || file.size === 0) return { error: 'Choose the tender file (.xlsx).' };
    if (file.size > MAX_BYTES) return { error: `${file.name} is larger than 15 MB.` };
    if (/\.xls$/i.test(file.name))
      return { error: 'This is an old Excel file (.xls): save it as .xlsx in Excel and upload it again.' };
    if (!/\.xlsx$/i.test(file.name)) return { error: 'Upload the tender as an .xlsx file.' };
    if (parsed.data.customerId) {
      const org = await organizationsRepo.getOrganization(w.scope, parsed.data.customerId);
      if (!org) return { error: 'Choose one of your customers.' };
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const safeName =
      file.name
        .replace(/[^A-Za-z0-9._-]+/g, '-')
        .replace(/^[-.]+/, '')
        .slice(0, 80) || 'tender.xlsx';
    const storageKey = `uploads/${w.scope.tenantId}/${randomUUID()}/${safeName}`;
    await storage().put(
      storageKey,
      bytes,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    const fileId = await filesRepo.createUpload(w.scope, {
      storageKey,
      filename: file.name.slice(0, 200),
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      sizeBytes: file.size,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    });
    const tenant = await tenantsRepo.getTenant(w.scope);
    const id = await tendersRepo.createTender(w.scope, {
      name: parsed.data.name,
      customerId: parsed.data.customerId,
      fileId,
      deadlineAt: parsed.data.deadline ? zonedTime(parsed.data.deadline, '17:00', tenant.timezone) : null,
    });
    await queue().send('tender.parse', { tenderId: id }, { priority: 10 });
    redirect(`/app/tenders/${id}`);
  },
);

const Choice = z.object({
  name: z.string().min(1).max(31),
  include: z.boolean(),
  headerRow: z.number().int().min(0).max(100),
  fields: z.record(z.string(), z.string().max(40)),
  defaultMode: z.enum(MODES).nullable(),
});
const Confirm = z.object({
  tenderId: z.uuid(),
  sheets: z.array(Choice).min(1).max(10),
  markupPercent: z.number().min(0).max(200).nullable(),
  volumeDiscount: z
    .object({ minVolume: z.number().positive(), reducePoints: z.number().min(0).max(50) })
    .nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/, 'Prices need a three-letter currency'),
});

export const confirmMappingAction = tracedAction(
  async (_prev: TenderActionState, formData: FormData): Promise<TenderActionState> => {
    let input: unknown;
    try {
      input = JSON.parse(String(formData.get('payload') ?? ''));
    } catch {
      return { error: 'The form could not be read. Reload the page.' };
    }
    const parsed = Confirm.safeParse(input);
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check the columns' };
    const w = await worker(`/app/tenders/${parsed.data.tenderId}`, formData);
    if ('denied' in w) return { error: w.denied ?? null };
    const found = await tendersRepo.getTender(w.scope, parsed.data.tenderId);
    if (!found) return { error: 'This tender no longer exists.' };
    const state = found.tender.sheetMapping as unknown as tendersRepo.TenderMappingState | null;
    if (!state) return { error: 'The file is still being read.' };
    const mappings = parsed.data.sheets
      .filter((s) => s.include)
      .map((s) => {
        const sheet = state.sheets.find((x) => x.name === s.name);
        // The headers of the row the person chose (a sheet may have a title above its real header).
        const headers = sheet?.top?.[s.headerRow] ?? sheet?.headers ?? [];
        return { sheet, mapping: mappingFromChoice(s, headers) };
      });
    if (mappings.length === 0) return { error: 'Choose at least one sheet to price.' };
    for (const { sheet, mapping } of mappings) {
      if (!sheet) return { error: `The sheet ${mapping.sheet} is not in this file.` };
      const problems = mappingProblems(mapping);
      if (problems.length) return { error: `${mapping.sheet}: ${problems[0]}.` };
    }
    const ok = await tendersRepo.confirmMapping(w.scope, found.tender.id, {
      state: { ...state, mappings: mappings.map((m) => m.mapping) },
      strategy: { markupPercent: parsed.data.markupPercent, volumeDiscount: parsed.data.volumeDiscount },
      currency: parsed.data.currency,
      deadlineAt: found.tender.deadlineAt,
      now: w.now,
    });
    if (!ok) return { error: 'This tender is already being priced. The page shows its progress.' };
    await queue().send('tender.price', { tenderId: found.tender.id }, { priority: 10 });
    revalidatePath(`/app/tenders/${found.tender.id}`);
    return { error: null, done: 'Pricing started' };
  },
);

const Edit = z.object({
  tenderId: z.uuid(),
  laneId: z.uuid(),
  band: z.coerce.number().int().min(0).max(20),
  price: z
    .string()
    .trim()
    .regex(/^\d{1,9}(\.\d{1,2})?$/, 'Type the price as a number, e.g. 2303 or 11.06'),
});

export const editPriceAction = tracedAction(
  async (_prev: TenderActionState, formData: FormData): Promise<TenderActionState> => {
    const parsed = Edit.safeParse({
      tenderId: formData.get('tenderId'),
      laneId: formData.get('laneId'),
      band: formData.get('band') ?? 0,
      price: formData.get('price'),
    });
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check the price' };
    const w = await worker(`/app/tenders/${parsed.data.tenderId}`, formData);
    if ('denied' in w) return { error: w.denied ?? null };
    const found = await tendersRepo.getTender(w.scope, parsed.data.tenderId);
    if (!found || (found.tender.status !== 'review' && found.tender.status !== 'completed'))
      return { error: 'Prices can be edited once pricing has finished.' };
    // Minor units from the typed text, without floating point: "2303.5" → 230350.
    const [whole, cents = ''] = parsed.data.price.split('.');
    const sellMinor = Number(whole) * 100 + Number(cents.padEnd(2, '0'));
    const lane = await tendersRepo.editLanePrice(w.scope, {
      tenderId: found.tender.id,
      currency: found.tender.currency ?? (await tenantsRepo.getTenant(w.scope)).currency,
      laneId: parsed.data.laneId,
      band: parsed.data.band,
      sellMinor,
      userName: w.user.name,
      now: w.now,
    });
    if (!lane) return { error: 'This lane no longer exists.' };
    await buildOutput(await crewDeps(w.scope, w.now), found.tender.id);
    revalidatePath(`/app/tenders/${found.tender.id}`);
    return { error: null, done: 'Saved' };
  },
);

const Id = z.object({ tenderId: z.uuid() });

export const sendGapsAction = tracedAction(
  async (_prev: TenderActionState, formData: FormData): Promise<TenderActionState> => {
    const parsed = Id.safeParse({ tenderId: formData.get('tenderId') });
    if (!parsed.success) return { error: 'This tender no longer exists.' };
    const w = await worker(`/app/tenders/${parsed.data.tenderId}`, formData);
    if ('denied' in w) return { error: w.denied ?? null };
    const outcome = await sendGapsToPartners(await crewDeps(w.scope, w.now), parsed.data.tenderId);
    revalidatePath(`/app/tenders/${parsed.data.tenderId}`);
    if (outcome.kind === 'not_found') return { error: 'This tender no longer exists.' };
    if (outcome.kind === 'nothing_to_ask')
      return { error: 'No gap is waiting for partners: lanes already asked, or gaps a person must look at.' };
    const lanes = outcome.requests.reduce((n, r) => n + r.lanes, 0);
    const missing = outcome.noPartners.length
      ? ` No partners set up for ${outcome.noPartners.join(', ')}: those lanes stay with you.`
      : '';
    return {
      error: outcome.requests.length ? null : `No partners set up for ${outcome.noPartners.join(', ')}.`,
      done: outcome.requests.length
        ? `${outcome.requests.length} rate ${outcome.requests.length === 1 ? 'request' : 'requests'} for ${lanes} ${lanes === 1 ? 'lane' : 'lanes'} waiting for approval.${missing}`
        : undefined,
    };
  },
);

export const prepareSubmissionAction = tracedAction(
  async (_prev: TenderActionState, formData: FormData): Promise<TenderActionState> => {
    const parsed = Id.safeParse({ tenderId: formData.get('tenderId') });
    if (!parsed.success) return { error: 'This tender no longer exists.' };
    const w = await worker(`/app/tenders/${parsed.data.tenderId}`, formData);
    if ('denied' in w) return { error: w.denied ?? null };
    const outcome = await prepareSubmission(
      { ...(await crewDeps(w.scope, w.now)), userId: (w.user as CurrentUser).id },
      parsed.data.tenderId,
    );
    if (outcome.kind === 'drafted') redirect(`/app/approvals/${outcome.approvalId}`);
    return {
      error:
        outcome.kind === 'no_contact'
          ? 'Add an email address for this customer first (Customers).'
          : outcome.kind === 'not_ready'
            ? 'Pricing has not finished yet.'
            : 'This tender no longer exists.',
    };
  },
);

/** "Try again" after a stop: the file is read again (or priced again when the columns were confirmed). */
export const retryTenderAction = tracedAction(
  async (_prev: TenderActionState, formData: FormData): Promise<TenderActionState> => {
    const parsed = Id.safeParse({ tenderId: formData.get('tenderId') });
    if (!parsed.success) return { error: 'This tender no longer exists.' };
    const w = await worker(`/app/tenders/${parsed.data.tenderId}`, formData);
    if ('denied' in w) return { error: w.denied ?? null };
    const found = await tendersRepo.getTender(w.scope, parsed.data.tenderId);
    if (!found || found.tender.status !== 'failed') return { error: 'This tender is not stopped.' };
    const state = found.tender.sheetMapping as unknown as tendersRepo.TenderMappingState | null;
    if (state?.confirmed) {
      await tendersRepo.moveTender(w.scope, found.tender.id, { from: ['failed'], to: 'pricing', now: w.now });
      await queue().send('tender.price', { tenderId: found.tender.id }, { priority: 10 });
    } else await queue().send('tender.parse', { tenderId: found.tender.id }, { priority: 10 });
    revalidatePath(`/app/tenders/${found.tender.id}`);
    return { error: null, done: 'Started again' };
  },
);

const FromEmail = z.object({ messageId: z.uuid(), fileId: z.uuid() });

/** "Start tender" on an email with a tender attached (02 §3.12 trigger): the attachment becomes a tender. */
export const startTenderFromEmailAction = tracedAction(
  async (_prev: TenderActionState, formData: FormData): Promise<TenderActionState> => {
    const parsed = FromEmail.safeParse({
      messageId: formData.get('messageId'),
      fileId: formData.get('fileId'),
    });
    if (!parsed.success) return { error: 'This attachment no longer exists.' };
    const w = await worker(`/app/inbox/${parsed.data.messageId}`, formData);
    if ('denied' in w) return { error: w.denied ?? null };
    const message = await inboxRepo.getForProcessing(w.scope, parsed.data.messageId);
    const file = message?.attachments.find((a) => a.id === parsed.data.fileId);
    if (!message || !file) return { error: 'This attachment no longer exists.' };
    if (message.source !== 'live') return { error: 'A past email is read for rate memory only.' };
    if (!/\.xlsx$/i.test(file.filename)) return { error: 'Only an .xlsx file can be priced as a tender.' };
    const org = message.organizationId
      ? await organizationsRepo.getOrganization(w.scope, message.organizationId)
      : null;
    const customerId = org && (org.kind === 'customer' || org.roles.includes('customer')) ? org.id : null;
    const id = await tendersRepo.createTender(w.scope, {
      name: file.filename.replace(/\.xlsx$/i, '').slice(0, 160),
      customerId,
      fileId: file.id,
      deadlineAt: null,
    });
    await queue().send('tender.parse', { tenderId: id }, { priority: 10 });
    redirect(`/app/tenders/${id}`);
  },
);
