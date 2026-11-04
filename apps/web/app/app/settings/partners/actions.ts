'use server';

import { parsePartnersCsv, validatePartner } from '@marsa/core/partners';
import { canEditSettings } from '@marsa/core/roles';
import { organizationsRepo, tenantsRepo, writeAudit } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { tracedAction } from '@/lib/request-context';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';

// Settings › Partners (B232): the overseas agents the Procurement Officer asks for rates (02 §3.7 step 1),
// added one by one or from a spreadsheet saved as CSV. Same rights as the rate sheets and local charges.

export interface PartnerState {
  error: string | null;
  done?: string;
  fieldErrors?: Record<string, string>;
  /** What was typed, so a refused form comes back filled in (React resets a form after its action). */
  submitted?: {
    name: string;
    country: string;
    covers: string;
    services: string[];
    emails: string;
    preferred: boolean;
    language: string;
    type: string;
  };
}

export interface ImportState {
  error: string | null;
  done?: string;
  refused?: string[];
}

const KIND_WORDS: Record<string, string> = {
  customer: 'a customer',
  carrier: 'a carrier',
  shipper: 'a shipper',
};
/** A partner list is a few hundred rows: 2 MB is far more than any. */
const MAX_CSV_BYTES = 2 * 1024 * 1024;

async function editor(formData: FormData) {
  const { user, scope } = await requireAppUser('/app/settings/partners');
  if (!canEditSettings(user, 'sales'))
    return { scope, denied: 'Only the owner or a sales manager can change the partners.' };
  if (user.operator && formData.get('operatorConfirmed') !== 'true')
    return { scope, denied: `Confirm that you are changing this as ${user.name}.` };
  return { scope, denied: null };
}

export const savePartnerAction = tracedAction(
  async (_prev: PartnerState, formData: FormData): Promise<PartnerState> => {
    const e = await editor(formData);
    if (e.denied) return { error: e.denied };
    const id = z.uuid().safeParse(formData.get('id'));
    const submitted = {
      name: String(formData.get('name') ?? ''),
      country: String(formData.get('country') ?? ''),
      covers: String(formData.get('covers') ?? ''),
      services: formData.getAll('services').map(String),
      emails: String(formData.get('emails') ?? ''),
      preferred: formData.get('preferred') === 'on',
      language: String(formData.get('language') ?? 'en'),
      type: String(formData.get('type') ?? 'agent'),
    };
    const checked = validatePartner(submitted);
    if (!checked.ok) return { error: 'Some values need a look.', fieldErrors: checked.errors, submitted };
    const p = checked.value;
    const saved = await organizationsRepo.savePartner(e.scope, id.success ? id.data : null, p);
    if (!saved.ok) {
      if (saved.reason === 'not_found') return { error: 'This partner was removed. Close and add it again.' };
      const name =
        saved.reason === 'other_kind'
          ? `${p.name} is already in Marsa as ${KIND_WORDS[saved.kind] ?? saved.kind}`
          : 'Another partner has this name';
      return { error: 'Some values need a look.', fieldErrors: { name }, submitted };
    }
    await writeAudit(e.scope, {
      action: 'settings.partner_saved',
      summary: `${saved.created ? 'Added' : 'Changed'} the partner ${p.name}`,
      subjectType: 'organization',
      subjectId: saved.id,
      details: { country: p.country, covers: p.covers, services: p.services },
    });
    revalidatePath('/app/settings/partners');
    return { error: null, done: 'Saved. The next rate request can go to them.' };
  },
);

export const removePartnerAction = tracedAction(async (formData: FormData): Promise<void> => {
  const e = await editor(formData);
  if (e.denied) return;
  const id = z.uuid().safeParse(formData.get('id'));
  if (!id.success) return;
  if (await organizationsRepo.archivePartner(e.scope, id.data, await businessNow(e.scope))) {
    await writeAudit(e.scope, {
      action: 'settings.partner_removed',
      summary: 'Removed a partner from the list',
      subjectType: 'organization',
      subjectId: id.data,
    });
  }
  revalidatePath('/app/settings/partners');
});

export const importPartnersAction = tracedAction(
  async (_prev: ImportState, formData: FormData): Promise<ImportState> => {
    const e = await editor(formData);
    if (e.denied) return { error: e.denied };
    const file = formData.get('file');
    if (!(file instanceof File) || file.size === 0) return { error: 'Choose the list, saved as .csv.' };
    if (file.size > MAX_CSV_BYTES) return { error: 'The file is over 2 MB: is it the partner list?' };
    if (!/\.csv$/i.test(file.name))
      return { error: 'Save the spreadsheet as CSV (File › Save as › CSV UTF-8) and choose that file.' };
    const parsed = parsePartnersCsv(new TextDecoder('utf-8').decode(await file.arrayBuffer()));
    const refusedRows = parsed.errors.map((x) => `Line ${x.line}: ${x.message}`);
    if (parsed.partners.length === 0)
      return { error: 'No partner could be read from the file.', refused: refusedRows };
    const result = await organizationsRepo.importPartners(e.scope, parsed.partners, parsed.columns);
    await writeAudit(e.scope, {
      action: 'settings.partners_imported',
      summary: `Imported partners from ${file.name}: ${result.added} added, ${result.updated} updated`,
      details: {
        added: result.added,
        updated: result.updated,
        refused: refusedRows.length + result.refused.length,
      },
    });
    revalidatePath('/app/settings/partners');
    const refused = [...refusedRows, ...result.refused.map((r) => `${r.name}: ${r.reason}`)];
    return {
      error: null,
      done: `${result.added} added, ${result.updated} updated${refused.length ? `, ${refused.length} not imported` : ''}.`,
      refused,
    };
  },
);

export interface ProcurementSettingsState {
  error: string | null;
  done?: string;
  fieldErrors?: Record<string, string>;
}

const NUMBERS = [
  'partnersPerRequest',
  'responseDeadlineBusinessHours',
  'followUpAfterBusinessHours',
  'minResponsesToProceed',
] as const;

/** How suppliers are asked (M15): how many, how long to wait, when to follow up, the clause in quotes. */
export const saveProcurementAction = tracedAction(
  async (_prev: ProcurementSettingsState, formData: FormData): Promise<ProcurementSettingsState> => {
    const e = await editor(formData);
    if (e.denied) return { error: e.denied };
    const numbers: Record<string, number> = {};
    const bad: Record<string, string> = {};
    for (const k of NUMBERS) {
      const n = Number(String(formData.get(k) ?? '').trim());
      if (Number.isInteger(n)) numbers[k] = n;
      else bad[k] = 'Enter a whole number';
    }
    if (Object.keys(bad).length) return { error: 'Some values need a look.', fieldErrors: bad };
    const result = await tenantsRepo.updateSettings(e.scope, {
      procurement: {
        ...numbers,
        // Only co-pilot exists (B254): every batch is approved by a person.
        supervision: 'copilot',
        surchargeClause: String(formData.get('surchargeClause') ?? ''),
      },
    });
    if (!result.ok)
      return {
        error: 'Some values need a look.',
        fieldErrors: Object.fromEntries(
          result.errors.map((x) => [x.path.replace('procurement.', ''), x.message]),
        ),
      };
    revalidatePath('/app/settings/partners');
    return {
      error: null,
      done: result.changes.length ? 'Saved. The next request uses it.' : 'Nothing changed.',
    };
  },
);
