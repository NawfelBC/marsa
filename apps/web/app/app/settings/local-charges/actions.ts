'use server';

import { CHARGE_BASES, MODES, VAT_CATEGORIES } from '@marsa/core/enums';
import { currencyExponent } from '@marsa/core/format';
import { canEditSettings } from '@marsa/core/roles';
import { pricingRepo, writeAudit } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { tracedAction } from '@/lib/request-context';
import { requireAppUser } from '@/lib/session';

// Settings › Local charges (02 §2.11): the charges quotes add at each location by mode and direction.
// Quotes take local charges only from here and from rates, never from memory rules (D3).

export interface ChargeState {
  error: string | null;
  done?: string;
  fieldErrors?: Record<string, string>;
}

const Charge = z.object({
  id: z.uuid().optional(),
  locationCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{5}$/, 'Use a UN/LOCODE such as AEJEA'),
  mode: z.enum(MODES),
  direction: z.enum(['import', 'export', 'cross_trade']),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9_]{2,30}$/, 'Letters, digits and underscores'),
  name: z.string().trim().min(2, 'Name the charge').max(120),
  basis: z.enum(CHARGE_BASES),
  amount: z.coerce.number().min(0, 'Not below 0').max(1_000_000),
  minCharge: z.coerce.number().min(0).max(1_000_000).nullable(),
  amount40: z.coerce.number().min(0, 'Not below 0').max(1_000_000).nullable(),
  amount40hc: z.coerce.number().min(0, 'Not below 0').max(1_000_000).nullable(),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, 'A three-letter currency'),
  vatCategory: z.enum(VAT_CATEGORIES),
  active: z.boolean(),
});

const blank = (v: FormDataEntryValue | null) => (v === null || String(v).trim() === '' ? null : String(v));

async function editor(formData: FormData) {
  const { user, scope } = await requireAppUser('/app/settings/local-charges');
  if (!canEditSettings(user, 'sales'))
    return { scope, denied: 'Only the owner or a sales manager can change local charges.' };
  if (user.operator && formData.get('operatorConfirmed') !== 'true')
    return { scope, denied: `Confirm that you are changing this as ${user.name}.` };
  return { scope, denied: null };
}

export const saveLocalChargeAction = tracedAction(
  async (_prev: ChargeState, formData: FormData): Promise<ChargeState> => {
    const e = await editor(formData);
    if (e.denied) return { error: e.denied };
    const parsed = Charge.safeParse({
      id: blank(formData.get('id')) ?? undefined,
      locationCode: formData.get('locationCode'),
      mode: formData.get('mode'),
      direction: formData.get('direction'),
      code: formData.get('code'),
      name: formData.get('name'),
      basis: formData.get('basis'),
      amount: formData.get('amount'),
      minCharge: blank(formData.get('minCharge')),
      amount40: blank(formData.get('amount40')),
      amount40hc: blank(formData.get('amount40hc')),
      currency: formData.get('currency'),
      vatCategory: formData.get('vatCategory'),
      active: formData.get('active') === 'on',
    });
    if (!parsed.success) {
      return {
        error: 'Some values need a look.',
        fieldErrors: Object.fromEntries(
          parsed.error.issues.map((i) => [String(i.path[0] ?? 'form'), i.message]),
        ),
      };
    }
    const c = parsed.data;
    const minor = (v: number) => Math.round(v * 10 ** currencyExponent(c.currency));
    const id = await pricingRepo.saveLocalCharge(e.scope, c.id ?? null, {
      locationCode: c.locationCode,
      mode: c.mode,
      direction: c.direction,
      code: c.code,
      name: c.name,
      basis: c.basis,
      amountMinor: minor(c.amount),
      minChargeMinor: c.minCharge === null ? null : minor(c.minCharge),
      // A per-container charge can differ by size: the amount is the 20′ price, the others when given.
      amountByContainer:
        c.basis === 'per_container' && (c.amount40 !== null || c.amount40hc !== null)
          ? {
              '20': minor(c.amount),
              ...(c.amount40 !== null ? { '40': minor(c.amount40) } : {}),
              ...(c.amount40hc !== null ? { '40hc': minor(c.amount40hc) } : {}),
            }
          : null,
      currency: c.currency,
      vatCategory: c.vatCategory,
      active: c.active,
    });
    await writeAudit(e.scope, {
      action: 'settings.local_charge_saved',
      summary: `${c.id ? 'Changed' : 'Added'} the ${c.name} charge at ${c.locationCode}`,
      subjectType: 'local_charge',
      subjectId: id,
    });
    revalidatePath('/app/settings/local-charges');
    return { error: null, done: 'Saved. The next quote uses it.' };
  },
);

export const deleteLocalChargeAction = tracedAction(async (formData: FormData): Promise<void> => {
  const e = await editor(formData);
  if (e.denied) return;
  const id = z.uuid().safeParse(formData.get('id'));
  if (!id.success) return;
  if (await pricingRepo.deleteLocalCharge(e.scope, id.data)) {
    await writeAudit(e.scope, {
      action: 'settings.local_charge_deleted',
      summary: 'Deleted a local charge',
      subjectType: 'local_charge',
      subjectId: id.data,
    });
  }
  revalidatePath('/app/settings/local-charges');
});
