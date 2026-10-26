'use server';

import { MODES } from '@marsa/core/enums';
import { canEditSettings } from '@marsa/core/roles';
import { organizationsRepo, pricingRepo, tenantsRepo, writeAudit } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { tracedAction } from '@/lib/request-context';
import { requireAppUser } from '@/lib/session';

// Settings › Pricing and margins (02 §2.11): the Pricing Officer's defaults, saved as one audited
// settings change, and the margin rules (default, per mode, per customer, per lane).

export interface PricingState {
  error: string | null;
  done?: string;
  fieldErrors?: Record<string, string>;
  /** What was sent, so a refused form shows the person's own values again (React resets the form). */
  submitted?: Record<string, string>;
}

async function editor() {
  const { user, scope } = await requireAppUser('/app/settings/pricing');
  const denied = canEditSettings(user, 'sales')
    ? null
    : 'Only the owner or a sales manager can change pricing.';
  return { user, scope, denied };
}

const confirmed = (user: { operator?: unknown; name: string }, formData: FormData) =>
  user.operator && formData.get('operatorConfirmed') !== 'true'
    ? `Confirm that you are changing this as ${user.name}.`
    : null;

const NUMERIC = ['defaultMarkupPercent', 'minimumMarginPercent', 'roundSellTo', 'quoteValidityDays'] as const;

export const savePricingAction = tracedAction(
  async (_prev: PricingState, formData: FormData): Promise<PricingState> => {
    const e = await editor();
    if (e.denied !== null) return { error: e.denied };
    const unconfirmed = confirmed(e.user, formData);
    if (unconfirmed) return { error: unconfirmed };
    const submitted = Object.fromEntries(
      [...NUMERIC, 'defaultOptionOrder', 'allInWording', 'manualDestinations'].map((k) => [
        k,
        String(formData.get(k) ?? ''),
      ]),
    );
    const numbers: Record<string, number> = {};
    const notNumbers: Record<string, string> = {};
    for (const k of NUMERIC) {
      const raw = submitted[k]!.trim().replace(',', '.');
      const n = raw === '' ? Number.NaN : Number(raw);
      if (Number.isFinite(n)) numbers[k] = n;
      else notNumbers[k] = 'Enter a number';
    }
    if (Object.keys(notNumbers).length) {
      return { error: 'Some values need a look.', fieldErrors: notNumbers, submitted };
    }
    const patch = {
      pricing: {
        ...numbers,
        defaultOptionOrder: submitted.defaultOptionOrder,
        allInWording: submitted.allInWording === 'on',
        manualDestinations: [
          ...new Set(
            submitted
              .manualDestinations!.toUpperCase()
              .split(/[\s,;]+/)
              .filter(Boolean),
          ),
        ],
      },
    };
    const result = await tenantsRepo.updateSettings(e.scope, patch);
    if (!result.ok) {
      return {
        error: 'Some values need a look.',
        fieldErrors: Object.fromEntries(
          // A bad code in the list ("pricing.manualDestinations.1") belongs to the list's field.
          result.errors.map((x) => [x.path.replace('pricing.', '').replace(/\.\d+$/, ''), x.message]),
        ),
        submitted,
      };
    }
    revalidatePath('/app/settings/pricing');
    return {
      error: null,
      done: result.changes.length ? 'Saved. The next quote uses it.' : 'Nothing changed.',
    };
  },
);

const Rule = z
  .object({
    id: z.uuid().optional(),
    scope: z.enum(['default', 'mode', 'customer', 'lane']),
    mode: z.enum(MODES).nullable(),
    customerId: z.uuid().nullable(),
    originCode: z
      .string()
      .regex(/^[A-Z]{5}$/, 'Use a UN/LOCODE such as AEDXB')
      .nullable(),
    destinationCode: z
      .string()
      .regex(/^[A-Z]{5}$/, 'Use a UN/LOCODE such as DEFRA')
      .nullable(),
    markupValue: z.coerce.number().min(0, 'Not below 0').max(500, 'At most 500%'),
    floorPercent: z.coerce.number().min(0).max(500).nullable(),
    priority: z.coerce.number().int().min(0).max(100),
  })
  .refine((r) => r.scope !== 'mode' || r.mode !== null, { message: 'Pick the mode', path: ['mode'] })
  .refine((r) => r.scope !== 'customer' || r.customerId !== null, {
    message: 'Pick the customer',
    path: ['customerId'],
  })
  .refine((r) => r.scope !== 'lane' || (r.originCode !== null && r.destinationCode !== null), {
    message: 'A lane needs an origin and a destination',
    path: ['originCode'],
  });

const blank = (v: FormDataEntryValue | null) =>
  v === null || String(v).trim() === '' ? null : String(v).trim();

export const saveMarginRuleAction = tracedAction(
  async (_prev: PricingState, formData: FormData): Promise<PricingState> => {
    const e = await editor();
    if (e.denied !== null) return { error: e.denied };
    const unconfirmed = confirmed(e.user, formData);
    if (unconfirmed) return { error: unconfirmed };
    const parsed = Rule.safeParse({
      id: blank(formData.get('id')) ?? undefined,
      scope: formData.get('scope'),
      mode: blank(formData.get('mode')),
      customerId: blank(formData.get('customerId')),
      originCode: blank(formData.get('originCode'))?.toUpperCase() ?? null,
      destinationCode: blank(formData.get('destinationCode'))?.toUpperCase() ?? null,
      markupValue: formData.get('markupValue'),
      floorPercent: blank(formData.get('floorPercent')),
      priority: blank(formData.get('priority')) ?? 0,
    });
    if (!parsed.success) {
      return {
        error: 'Some values need a look.',
        fieldErrors: Object.fromEntries(
          parsed.error.issues.map((i) => [String(i.path[0] ?? 'form'), i.message]),
        ),
      };
    }
    const r = parsed.data;
    const customerId = r.scope === 'customer' || r.scope === 'lane' ? r.customerId : null;
    // The customer is one of this company's (ids come from the browser).
    if (customerId && (await organizationsRepo.getOrganization(e.scope, customerId)) === null)
      return {
        error: 'Some values need a look.',
        fieldErrors: { customerId: 'Pick the customer from the list' },
      };
    const ruleId = await pricingRepo.saveMarginRule(e.scope, r.id ?? null, {
      scope: r.scope,
      mode: r.scope === 'mode' || r.scope === 'lane' ? r.mode : null,
      customerId,
      originCode: r.scope === 'lane' ? r.originCode : null,
      destinationCode: r.scope === 'lane' ? r.destinationCode : null,
      markupType: 'percent',
      markupValue: r.markupValue,
      floorPercent: r.floorPercent,
      minMarginMinor: null,
      priority: r.priority,
    });
    await writeAudit(e.scope, {
      action: r.id ? 'margin_rule.updated' : 'margin_rule.created',
      summary: `${r.id ? 'Changed' : 'Added'} a ${r.scope} margin rule: ${r.markupValue}%${r.floorPercent !== null ? `, floor ${r.floorPercent}%` : ''}`,
      subjectType: 'margin_rule',
      subjectId: ruleId,
      details: { ...r, customerId },
    });
    revalidatePath('/app/settings/pricing');
    return { error: null, done: 'Rule saved.' };
  },
);

export const deleteMarginRuleAction = tracedAction(async (formData: FormData): Promise<void> => {
  const e = await editor();
  if (e.denied !== null || confirmed(e.user, formData)) return;
  const id = z.uuid().safeParse(formData.get('id'));
  if (!id.success) return;
  if (await pricingRepo.deleteMarginRule(e.scope, id.data)) {
    await writeAudit(e.scope, {
      action: 'margin_rule.deleted',
      summary: 'Removed a margin rule',
      subjectType: 'margin_rule',
      subjectId: id.data,
    });
  }
  revalidatePath('/app/settings/pricing');
});
