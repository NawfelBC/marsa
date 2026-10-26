'use server';

import { canRecordQuoteOutcome } from '@marsa/core/roles';
import { customersRepo, writeAudit } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { tracedAction } from '@/lib/request-context';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { listField } from './_lib/view';

// A customer's basic fields (02 §2.13): name, emails, phones, language, payment terms. The crew reads
// these (the preferred language, the emails that identify a sender), so every change is audited.

export interface CustomerFormState {
  error: string | null;
  done?: string;
  submitted?: Record<string, string>;
}

const Edit = z.object({
  id: z.uuid(),
  name: z.string().trim().min(2, 'Enter the customer’s name.').max(200),
  emails: z.array(z.email('One of the emails is not an email address.')).max(10, 'At most 10 emails.'),
  phones: z
    .array(z.string().regex(/^\+?[\d ()-]{6,24}$/, 'One of the phone numbers is not a phone number.'))
    .max(10, 'At most 10 phone numbers.'),
  preferredLanguage: z.enum(['en', 'ar']),
  paymentTermsDays: z.coerce
    .number()
    .int('Payment terms are whole days.')
    .min(0)
    .max(365, 'Payment terms are at most 365 days.')
    .nullable(),
});

export const updateCustomerAction = tracedAction(
  async (_prev: CustomerFormState, formData: FormData): Promise<CustomerFormState> => {
    const submitted = Object.fromEntries(
      ['name', 'emails', 'phones', 'preferredLanguage', 'paymentTermsDays'].map((k) => [
        k,
        String(formData.get(k) ?? ''),
      ]),
    );
    const terms = submitted.paymentTermsDays!.trim();
    const parsed = Edit.safeParse({
      id: formData.get('id'),
      name: submitted.name,
      emails: listField(submitted.emails!).map((e) => e.toLowerCase()),
      phones: listField(submitted.phones!),
      preferredLanguage: submitted.preferredLanguage,
      paymentTermsDays: terms === '' ? null : terms,
    });
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check the fields.', submitted };
    const { user, scope } = await requireAppUser(`/app/customers/${parsed.data.id}`);
    if (!canRecordQuoteOutcome(user))
      return { error: 'Only the owner, management or sales can edit customers.', submitted };
    if (user.operator && formData.get('operatorConfirmed') !== 'true')
      return { error: `Confirm that you are editing this as ${user.name}.`, submitted };
    const { id, ...edit } = parsed.data;
    const saved = await customersRepo.updateCustomer(scope, id, edit, await businessNow(scope));
    if (!saved) return { error: 'This customer no longer exists.', submitted };
    await writeAudit(scope, {
      action: 'customer.updated',
      summary: `${user.name} updated ${edit.name}`,
      subjectType: 'organization',
      subjectId: id,
      details: { fields: edit },
    });
    revalidatePath(`/app/customers/${id}`);
    return { error: null, done: 'Saved.', submitted };
  },
);
