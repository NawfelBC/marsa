'use server';

import { tracedAction } from '@/lib/request-context';
import { numberOf, readNumbers, saveSection } from '../_components/save';
import type { SectionState } from '../_components/section-state';

// Settings › Invoices and VAT (02 §2.11): the Accounts Payable Officer's checks. Exchange rates are the
// operator's (read-only for clients).

const NUMBERS = {
  flagDifferencesAboveMinor: 'money',
  'expectedCostThreshold.percent': 'number',
  vatRatePercent: 'number',
  duplicateWindowDays: 'number',
  unbilledMinimumMinor: 'money',
} as const;
const FIELDS = [...Object.keys(NUMBERS), 'invoiceBatchTime', 'requireSupplierTrnForUae', 'fx.rates'];

/** "USD 3.6725" per line → { USD: 3.6725 }; a line that is not a currency and a rate is an error. */
function fxRates(text: string): Record<string, number> | string {
  const rates: Record<string, number> = {};
  for (const line of text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)) {
    const [code, raw] = line.split(/[\s=:]+/);
    const rate = numberOf(raw);
    if (!code || !/^[A-Za-z]{3}$/.test(code) || rate === null || rate <= 0)
      return `"${line}" is not a currency and a rate, like USD 3.6725`;
    rates[code.toUpperCase()] = rate;
  }
  return rates;
}

export const saveInvoiceRulesAction = tracedAction(
  async (_prev: SectionState, formData: FormData): Promise<SectionState> =>
    saveSection(formData, {
      path: '/app/settings/invoices',
      department: 'finance',
      denied: 'Only the owner or a finance manager can change this.',
      fields: FIELDS,
      prefix: 'invoices.',
      done: 'Saved. The next invoice is checked with it.',
      build: (v, { operator, currency }) => {
        const { numbers, errors } = readNumbers(v, NUMBERS, currency);
        const rates = operator ? fxRates(v['fx.rates'] ?? '') : {};
        if (typeof rates === 'string') errors['fx.rates'] = rates;
        if (Object.keys(errors).length) return { fieldErrors: errors };
        return {
          // The operator's rate list is the whole list: a currency taken out is removed.
          ...(operator ? { replace: ['invoices.fx.rates'] } : {}),
          patch: {
            invoices: {
              flagDifferencesAboveMinor: numbers.flagDifferencesAboveMinor,
              expectedCostThreshold: { percent: numbers['expectedCostThreshold.percent'] },
              vatRatePercent: numbers.vatRatePercent,
              duplicateWindowDays: numbers.duplicateWindowDays,
              unbilledMinimumMinor: numbers.unbilledMinimumMinor,
              invoiceBatchTime: v.invoiceBatchTime,
              requireSupplierTrnForUae: v.requireSupplierTrnForUae === 'on',
              ...(operator && typeof rates !== 'string' ? { fx: { rates } } : {}),
            },
          },
        };
      },
    }),
);
