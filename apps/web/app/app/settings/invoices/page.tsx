import { canEditSettings } from '@marsa/core/roles';
import { supplierInvoicesRepo, tenantsRepo } from '@marsa/db';
import { accountingLabel } from '@marsa/integrations';
import { Card, CardHeader, Chip, Stack } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { requireAppUser } from '@/lib/session';
import { SettingsFrame } from '../_components/frame';
import { MappingForm } from './forms';
import { InvoiceRulesForm } from './rules-form';

export const metadata: Metadata = { title: 'Invoices and VAT' };

const VAT: Record<string, string> = {
  standard: 'Standard',
  zero: 'Zero-rated',
  exempt: 'Exempt',
  out_of_scope: 'Out of scope',
};

export default async function InvoiceSettingsPage() {
  const { user, scope } = await requireAppUser('/app/settings/invoices');
  const [tenant, rules, mappings] = await Promise.all([
    tenantsRepo.getTenant(scope),
    tenantsRepo.getRules(scope),
    supplierInvoicesRepo.accountMappings(scope),
  ]);
  const accounting = await accountingLabel(scope, tenant.isDemo);
  const rows = rules.invoices.chargeCodes.map((c) => ({
    code: c.code,
    name: c.name,
    vat: VAT[c.vatCategory] ?? c.vatCategory,
    accountCode: mappings.get(c.code)?.accountCode ?? '',
    taxCode: mappings.get(c.code)?.taxCode ?? '',
  }));
  const unmapped = rows.filter((r) => !r.accountCode).length;
  const zoho = accounting === 'Zoho Books' && !tenant.isDemo;
  const inv = rules.invoices;
  const isOperator = user.operator !== null;
  return (
    <SettingsFrame
      section="invoices"
      title="Invoices and VAT"
      sub="Checks run by the Accounts Payable Officer, and where each charge goes in your accounting system."
    >
      <Card as="section" aria-label="Invoices and VAT">
        <CardHeader title="Invoices and VAT" subtitle="Checks run by the Accounts Payable Officer" />
        <InvoiceRulesForm
          canEdit={canEditSettings(user, 'finance') || isOperator}
          isOperator={isOperator}
          actingAs={isOperator ? user.name : null}
          values={{
            currency: tenant.currency,
            flagDifferencesAbove: inv.flagDifferencesAboveMinor / 100,
            flagPercent: inv.expectedCostThreshold.percent,
            vatRatePercent: inv.vatRatePercent,
            requireSupplierTrnForUae: inv.requireSupplierTrnForUae,
            duplicateWindowDays: inv.duplicateWindowDays,
            invoiceBatchTime: inv.invoiceBatchTime,
            unbilledMinimum: inv.unbilledMinimumMinor / 100,
            fxBase: inv.fx.base,
            fxRates: Object.entries(inv.fx.rates),
          }}
        />
      </Card>
      <Card>
        <Stack gap={12}>
          <CardHeader
            title="Charge codes and accounts"
            subtitle={`Batch of clean invoices prepared daily at ${rules.invoices.invoiceBatchTime}. Ask your accountant to confirm the VAT column.${
              zoho
                ? ' For Zoho Books, enter the account ID and tax ID as Zoho shows them; standard-rated codes need a tax ID.'
                : ''
            }`}
            action={
              unmapped === 0 ? (
                <Chip tone="ok" dot>
                  All codes mapped
                </Chip>
              ) : (
                <Chip tone={zoho ? 'warn' : 'muted'} dot>
                  {unmapped} not mapped{zoho ? ': posting to Zoho Books waits for them' : ''}
                </Chip>
              )
            }
          />
          <MappingForm
            rows={rows}
            canEdit={canEditSettings(user, 'finance')}
            actingAs={user.operator ? user.name : null}
          />
        </Stack>
      </Card>
    </SettingsFrame>
  );
}
