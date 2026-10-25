import { canEditSettings } from '@marsa/core/roles';
import { supplierInvoicesRepo, tenantsRepo } from '@marsa/db';
import { accountingLabel } from '@marsa/integrations';
import { Card, CardHeader, Chip, PageHead, Stack } from '@marsa/ui';
import type { Metadata } from 'next';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../../_shell/screen';
import { MappingForm } from './forms';

export const metadata: Metadata = { title: 'Invoices settings' };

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
  return (
    <AppScreen
      active={null}
      mobile={{
        title: 'Invoices',
        subtitle: 'Rules and settings',
        back: { href: '/app/more', label: 'Back' },
      }}
      shared={
        <>
          <PageHead
            eyebrow="Rules and settings"
            title="Invoices"
            sub={`Where each charge goes in ${accounting}. Supplier invoices post line by line to these accounts.`}
          />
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
        </>
      }
    />
  );
}
