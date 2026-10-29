'use server';

import { usersRepo } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { tracedAction } from '@/lib/request-context';
import { requireAppUser } from '@/lib/session';
import type { SectionState } from '../_components/section-state';

// Your profile (02 §2.3): the person's own name, title, how the crew addresses them and the WhatsApp
// number their brief and approvals reach. Role, department and limits stay with the owner (Team).

export type ProfileState = SectionState;

const FIELDS = ['name', 'title', 'salutation', 'whatsappPhone'] as const;

const Profile = z.object({
  name: z.string().trim().min(2, 'Give your name.').max(120),
  title: z.string().trim().max(80),
  salutation: z.string().trim().max(60),
  whatsappPhone: z
    .string()
    .trim()
    .transform((v) => v.replace(/[\s()-]/g, ''))
    .refine((v) => v === '' || /^\+\d{8,15}$/.test(v), 'An international number like +971501234567.'),
});

/** A number already someone else's would route their WhatsApp messages and the brief wrongly. */
const PHONE_TAKEN = {
  colleague: 'This WhatsApp number belongs to a colleague.',
  contact: 'This WhatsApp number belongs to a customer or partner contact.',
} as const;

export const updateProfileAction = tracedAction(
  async (_prev: ProfileState, formData: FormData): Promise<ProfileState> => {
    const { user, scope } = await requireAppUser('/app/settings/profile');
    if (user.operator) return { error: 'Only the person themselves changes their profile.' };
    // What was sent comes back on a refusal, so the fields keep the person's own values.
    const submitted = Object.fromEntries(FIELDS.map((k) => [k, String(formData.get(k) ?? '')]));
    const parsed = Profile.safeParse(submitted);
    if (!parsed.success)
      return {
        error: 'Some values need a look.',
        fieldErrors: Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])),
        submitted,
      };
    const p = parsed.data;
    const taken = p.whatsappPhone ? await usersRepo.whatsappInUse(scope, p.whatsappPhone, user.id) : null;
    if (taken)
      return {
        error: 'Some values need a look.',
        fieldErrors: { whatsappPhone: PHONE_TAKEN[taken] },
        submitted,
      };
    const result = await usersRepo.updateUser(scope, user.id, {
      name: p.name,
      title: p.title || null,
      salutation: p.salutation || null,
      whatsappPhone: p.whatsappPhone || null,
    });
    if (!result.ok) return { error: 'Your profile could not be saved.' };
    revalidatePath('/app/settings/profile');
    return { error: null, done: 'Saved.' };
  },
);
