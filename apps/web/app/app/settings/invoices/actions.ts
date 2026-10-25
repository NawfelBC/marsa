'use server';

import { canEditSettings } from '@marsa/core/roles';
import { supplierInvoicesRepo, tenantsRepo } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { tracedAction } from '@/lib/request-context';
import { requireAppUser } from '@/lib/session';

// Settings › Invoices (02 §3.4 Settings): each charge code's account and tax code in the accounting
// system. Posting to Zoho Books needs a mapping for every code on the invoice.

export interface MappingState {
  error: string | null;
  saved?: number;
}

const Code = z
  .string()
  .trim()
  .max(60)
  .regex(/^[A-Za-z0-9 ._/-]*$/, 'Use letters, digits, dots, dashes or slashes');

export const saveMappingsAction = tracedAction(
  async (_prev: MappingState, formData: FormData): Promise<MappingState> => {
    const { user, scope } = await requireAppUser('/app/settings/invoices');
    if (!canEditSettings(user, 'finance'))
      return { error: 'Only the owner or a finance manager can change this.' };
    if (user.operator && formData.get('operatorConfirmed') !== 'true') {
      return { error: `Confirm that you are changing this as ${user.name}.` };
    }
    const known = new Set((await tenantsRepo.getRules(scope)).invoices.chargeCodes.map((c) => c.code));
    const rows: Array<{ chargeCode: string; accountCode: string | null; taxCode: string | null }> = [];
    for (const code of known) {
      const account = Code.safeParse(formData.get(`account:${code}`) ?? '');
      const tax = Code.safeParse(formData.get(`tax:${code}`) ?? '');
      if (!account.success || !tax.success) {
        return { error: `${code}: ${(account.error ?? tax.error)?.issues[0]?.message ?? 'not valid'}` };
      }
      if (!account.data && tax.data) return { error: `${code}: add the account before the tax code.` };
      rows.push({ chargeCode: code, accountCode: account.data || null, taxCode: tax.data || null });
    }
    const { mapped } = await supplierInvoicesRepo.replaceAccountMappings(scope, rows);
    revalidatePath('/app/settings/invoices');
    return { error: null, saved: mapped };
  },
);
