import { currencyExponent } from '@marsa/core/format';
import { canEditSettings } from '@marsa/core/roles';
import { supplierInvoicesRepo, tenantsRepo } from '@marsa/db';
import { accountingLabel } from '@marsa/integrations';
import { StatusDot } from '@marsa/ui';
import type { Metadata } from 'next';
import { requireAppUser } from '@/lib/session';
import { SettingsFrame } from '../_components/frame';
import { SettingsSection } from '../_components/rows';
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
  // Typed in the tenant currency, stored in its minor units (3 decimals for KWD, BHD, OMR).
  const unit = 10 ** currencyExponent(tenant.currency);
  const isOperator = user.operator !== null;
  return (
    <SettingsFrame section="invoices">
      <InvoiceRulesForm
        canEdit={canEditSettings(user, 'finance') || isOperator}
        isOperator={isOperator}
        actingAs={isOperator ? user.name : null}
        values={{
          currency: tenant.currency,
          flagDifferencesAbove: inv.flagDifferencesAboveMinor / unit,
          flagPercent: inv.expectedCostThreshold.percent,
          vatRatePercent: inv.vatRatePercent,
          requireSupplierTrnForUae: inv.requireSupplierTrnForUae,
          duplicateWindowDays: inv.duplicateWindowDays,
          invoiceBatchTime: inv.invoiceBatchTime,
          unbilledMinimum: inv.unbilledMinimumMinor / unit,
          fxBase: inv.fx.base,
          fxRates: Object.entries(inv.fx.rates),
        }}
      />
      <SettingsSection
        title="Charge codes and accounts"
        meta={`Where each charge goes in ${accounting}. Ask your accountant to confirm the VAT column.${
          zoho
            ? ' For Zoho Books, enter the account ID and tax ID as Zoho shows them; standard-rated codes need a tax ID.'
            : ''
        }`}
        action={
          unmapped === 0 ? (
            <StatusDot tone="ok">All codes mapped</StatusDot>
          ) : (
            <StatusDot tone={zoho ? 'warn' : 'muted'}>
              {unmapped} not mapped{zoho ? ': posting to Zoho Books waits for them' : ''}
            </StatusDot>
          )
        }
      >
        <MappingForm
          rows={rows}
          canEdit={canEditSettings(user, 'finance')}
          actingAs={user.operator ? user.name : null}
        />
      </SettingsSection>
    </SettingsFrame>
  );
}
