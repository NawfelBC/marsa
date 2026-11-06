'use server';

import {
  ContactCoverageSchema,
  ContactInput,
  parseLaneTags,
  type ContactCoverage,
} from '@marsa/core/freight';
import { canEditSettings } from '@marsa/core/roles';
import { supplierContactsRepo } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { tracedAction } from '@/lib/request-context';
import { requireAppUser } from '@/lib/session';

// A supplier's contacts (B271): who handles which leg, mode, lane and cargo, with a priority, a default
// and an active flag; how many are asked per leg; the tags suggested from past emails. The same rights
// as Settings › Partners.

export interface ContactState {
  error: string | null;
  done?: string;
  fieldErrors?: Record<string, string>;
  /** What was typed, so a refused form comes back filled in. */
  submitted?: ContactFormValues;
}

export interface ContactFormValues {
  name: string;
  email: string;
  phone: string;
  roleTitle: string;
  notes: string;
  priority: string;
  modes: string[];
  legs: string[];
  lanes: string;
  cargo: string[];
}

async function editor(supplierId: string, formData: FormData) {
  const { user, scope } = await requireAppUser(`/app/suppliers/${supplierId}`);
  if (!canEditSettings(user, 'sales'))
    return { denied: 'Only the owner or a sales manager can change suppliers’ contacts.' } as const;
  if (user.operator && formData.get('operatorConfirmed') !== 'true')
    return { denied: `Confirm that you are changing this as ${user.name}.` } as const;
  const supplier = await supplierContactsRepo.getSupplier(scope, supplierId);
  if (!supplier) return { denied: 'This supplier no longer exists.' } as const;
  return { user, scope, supplier, denied: null } as const;
}

const Id = z.uuid();

function valuesOf(formData: FormData): ContactFormValues {
  const s = (k: string) => String(formData.get(k) ?? '');
  return {
    name: s('name'),
    email: s('email'),
    phone: s('phone'),
    roleTitle: s('roleTitle'),
    notes: s('notes'),
    priority: s('priority') || '1',
    modes: formData.getAll('modes').map(String),
    legs: formData.getAll('legs').map(String),
    lanes: s('lanes'),
    cargo: formData.getAll('cargo').map(String),
  };
}

/** The tags as typed: lanes as text ("from AEJEA, to KSA"), the rest as ticks. */
function coverageFrom(v: ContactFormValues): { coverage: ContactCoverage | null; error: string | null } {
  const lanes = parseLaneTags(v.lanes);
  if (lanes.unknown.length)
    return {
      coverage: null,
      error: `Not a port, airport, city, country or region: ${lanes.unknown.join(', ')}`,
    };
  const parsed = ContactCoverageSchema.safeParse({
    modes: v.modes,
    legs: v.legs,
    lanes: lanes.tags,
    cargo: v.cargo,
  });
  return parsed.success
    ? { coverage: parsed.data, error: null }
    : { coverage: null, error: 'Some tags are not ones Marsa knows' };
}

export const saveContactAction = tracedAction(
  async (_prev: ContactState, formData: FormData): Promise<ContactState> => {
    const supplierId = Id.safeParse(formData.get('supplierId'));
    if (!supplierId.success) return { error: 'This supplier no longer exists.' };
    const e = await editor(supplierId.data, formData);
    if (e.denied) return { error: e.denied };
    const submitted = valuesOf(formData);
    const { coverage, error } = coverageFrom(submitted);
    if (!coverage)
      return { error: 'Some values need a look.', fieldErrors: { lanes: error ?? '' }, submitted };
    const parsed = ContactInput.safeParse({
      name: submitted.name,
      email: submitted.email,
      phone: submitted.phone,
      roleTitle: submitted.roleTitle,
      notes: submitted.notes,
      priority: submitted.priority,
      coverage,
    });
    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0])] ??= issue.message;
      return { error: 'Some values need a look.', fieldErrors, submitted };
    }
    const contactId = Id.safeParse(formData.get('contactId'));
    const saved = contactId.success
      ? await supplierContactsRepo.updateSupplierContact(e.scope, contactId.data, parsed.data, {
          by: e.user.name,
          supplierId: e.supplier.id,
        })
      : await supplierContactsRepo.addSupplierContact(e.scope, supplierId.data, parsed.data, {
          by: e.user.name,
        });
    if (!saved.ok)
      return saved.reason === 'duplicate_email'
        ? {
            error: 'Some values need a look.',
            fieldErrors: { email: 'Another contact of this supplier has this email' },
            submitted,
          }
        : { error: 'This contact no longer exists.' };
    // Editing suggested tags confirms them as edited: the contact is then asked (B271).
    if (contactId.success && formData.get('confirmSuggestion') === 'true')
      await supplierContactsRepo.decideSuggestion(
        e.scope,
        contactId.data,
        { confirm: true, coverage: parsed.data.coverage },
        { by: e.user.name, supplierId: e.supplier.id },
      );
    revalidatePath(`/app/suppliers/${supplierId.data}`);
    return {
      error: null,
      done: contactId.success ? 'Saved.' : 'Added. The next rate request can go to them.',
    };
  },
);

const Toggle = z.object({ supplierId: Id, contactId: Id });

/** Deactivate (never asked again) or reactivate a contact. */
export const setContactActiveAction = tracedAction(async (formData: FormData): Promise<void> => {
  const ids = Toggle.safeParse({
    supplierId: formData.get('supplierId'),
    contactId: formData.get('contactId'),
  });
  if (!ids.success) return;
  const e = await editor(ids.data.supplierId, formData);
  if (e.denied) return;
  await supplierContactsRepo.setContactActive(
    e.scope,
    ids.data.contactId,
    formData.get('active') === 'true',
    { by: e.user.name, supplierId: e.supplier.id },
  );
  revalidatePath(`/app/suppliers/${ids.data.supplierId}`);
});

/** The default contact: asked when no contact is tagged for a leg. */
export const setDefaultContactAction = tracedAction(async (formData: FormData): Promise<void> => {
  const ids = Toggle.safeParse({
    supplierId: formData.get('supplierId'),
    contactId: formData.get('contactId'),
  });
  if (!ids.success) return;
  const e = await editor(ids.data.supplierId, formData);
  if (e.denied) return;
  await supplierContactsRepo.setDefaultContact(e.scope, ids.data.contactId, {
    by: e.user.name,
    supplierId: e.supplier.id,
  });
  revalidatePath(`/app/suppliers/${ids.data.supplierId}`);
});

export interface PerLegState {
  error: string | null;
  done?: string;
}

/** Ask only the top contact for each leg, or the top 2 or 3. */
export const setContactsPerLegAction = tracedAction(
  async (_prev: PerLegState, formData: FormData): Promise<PerLegState> => {
    const supplierId = Id.safeParse(formData.get('supplierId'));
    const n = z.coerce.number().int().min(1).max(5).safeParse(formData.get('contactsPerLeg'));
    if (!supplierId.success || !n.success) return { error: 'Choose how many contacts to ask.' };
    const e = await editor(supplierId.data, formData);
    if (e.denied) return { error: e.denied };
    await supplierContactsRepo.setContactsPerLeg(e.scope, supplierId.data, n.data);
    revalidatePath(`/app/suppliers/${supplierId.data}`);
    return { error: null, done: 'Saved.' };
  },
);

/** Suggested tags from past emails: confirmed as they are, or dismissed. Editing goes through the form. */
export const decideSuggestionAction = tracedAction(async (formData: FormData): Promise<void> => {
  const ids = Toggle.safeParse({
    supplierId: formData.get('supplierId'),
    contactId: formData.get('contactId'),
  });
  if (!ids.success) return;
  const e = await editor(ids.data.supplierId, formData);
  if (e.denied) return;
  const confirm = formData.get('decision') === 'confirm';
  await supplierContactsRepo.decideSuggestion(
    e.scope,
    ids.data.contactId,
    confirm ? { confirm: true } : { confirm: false },
    { by: e.user.name, supplierId: e.supplier.id },
  );
  revalidatePath(`/app/suppliers/${ids.data.supplierId}`);
});
