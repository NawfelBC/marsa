import { currencyExponent, formatMoney } from '@marsa/core/format';
import { canEditSettings } from '@marsa/core/roles';
import { pricingRepo, tenantsRepo } from '@marsa/db';
import { Badge, Button, ConfirmButton } from '@marsa/ui';
import type { Metadata } from 'next';
import { requireAppUser } from '@/lib/session';
import { SettingsFrame } from '../_components/frame';
import { SettingsSection } from '../_components/rows';
import { deleteLocalChargeAction } from './actions';
import { ChargeForm } from './forms';

export const metadata: Metadata = { title: 'Local charges' };

const MODE: Record<string, string> = { air: 'Air', sea_fcl: 'Sea FCL', sea_lcl: 'Sea LCL', road: 'Road' };
const BASIS: Record<string, string> = {
  per_shipment: 'per shipment',
  per_container: 'per container',
  per_kg: 'per kg',
  per_cbm: 'per cbm',
  per_document: 'per document',
};
const VAT: Record<string, string> = {
  standard: 'Standard',
  zero: 'Zero-rated',
  exempt: 'Exempt',
  out_of_scope: 'Out of scope',
};

export default async function LocalChargesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const sp = await searchParams;
  const { user, scope } = await requireAppUser('/app/settings/local-charges');
  const [charges, tenant] = await Promise.all([
    pricingRepo.listLocalCharges(scope),
    tenantsRepo.getTenant(scope),
  ]);
  const canEdit = canEditSettings(user, 'sales');
  const actingAs = user.operator ? user.name : null;
  const editing = sp.charge ? charges.find((c) => c.id === sp.charge) : undefined;
  const adding = sp.charge === 'new';
  const groups = new Map<string, typeof charges>();
  for (const c of charges) {
    const key = `${c.locationCode} · ${MODE[c.mode] ?? c.mode} · ${c.direction === 'export' ? 'Export' : c.direction === 'import' ? 'Import' : 'Cross trade'}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  // Plain numbers for the form (no thousands separators to parse back).
  const decimals = (minor: number, currency: string) => String(minor / 10 ** currencyExponent(currency));
  return (
    <SettingsFrame section="local-charges">
      <SettingsSection
        id="charge-form"
        title="Charges by port and airport"
        meta="What quotes add at each port and airport, by mode and direction. Charges come only from here and from rate sheets."
        action={
          canEdit && !adding && !editing ? (
            <Button href="/app/settings/local-charges?charge=new#charge-form" size="sm">
              Add a charge
            </Button>
          ) : null
        }
      >
        {canEdit && (adding || editing) ? (
          <ChargeForm
            key={editing?.id ?? 'new'}
            actingAs={actingAs}
            submitLabel={editing ? 'Save the charge' : 'Add the charge'}
            charge={
              editing
                ? {
                    id: editing.id,
                    locationCode: editing.locationCode,
                    mode: editing.mode,
                    direction: editing.direction,
                    code: editing.code,
                    name: editing.name,
                    basis: editing.basis,
                    amount: decimals(
                      editing.amountByContainer?.['20'] ?? editing.amountMinor,
                      editing.currency,
                    ),
                    amount40:
                      editing.amountByContainer?.['40'] !== undefined
                        ? decimals(editing.amountByContainer['40'], editing.currency)
                        : '',
                    amount40hc:
                      editing.amountByContainer?.['40hc'] !== undefined
                        ? decimals(editing.amountByContainer['40hc'], editing.currency)
                        : '',
                    minCharge:
                      editing.minChargeMinor === null
                        ? ''
                        : decimals(editing.minChargeMinor, editing.currency),
                    currency: editing.currency,
                    vatCategory: editing.vatCategory,
                    active: editing.active,
                  }
                : {
                    id: null,
                    locationCode: '',
                    mode: 'sea_fcl',
                    direction: 'import',
                    code: '',
                    name: '',
                    basis: 'per_shipment',
                    amount: '',
                    amount40: '',
                    amount40hc: '',
                    minCharge: '',
                    currency: tenant.currency,
                    vatCategory: 'standard',
                    active: true,
                  }
            }
          />
        ) : null}
        {charges.length === 0 ? (
          <p className="meta">
            No local charges yet. Add the charges your quotes should carry at each location.
          </p>
        ) : null}
      </SettingsSection>
      {[...groups].map(([group, rows]) => (
        <SettingsSection
          key={group}
          title={group}
          meta={`${rows.length} charge${rows.length === 1 ? '' : 's'}`}
        >
          <div className="panel tbl-wrap" tabIndex={0} role="group" aria-label={`${group} charges`}>
            <table className="tbl">
              <caption className="sr-only">{group}</caption>
              <thead>
                <tr>
                  <th scope="col">Charge</th>
                  <th scope="col">Amount</th>
                  <th scope="col">VAT</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id}>
                    <td className="strong">
                      <span className="set-code">
                        <span>
                          {c.name} {c.active ? null : <Badge>Off</Badge>}
                        </span>
                        <span className="meta mono">{c.code}</span>
                      </span>
                    </td>
                    <td className="num">
                      {c.basis === 'per_container' && c.amountByContainer
                        ? Object.entries(c.amountByContainer)
                            .map(
                              ([size, minor]) =>
                                `${size === '40hc' ? '40′ HC' : `${size}′`} ${formatMoney(minor, c.currency)}`,
                            )
                            .join(' · ')
                        : `${formatMoney(c.amountMinor, c.currency)} ${BASIS[c.basis] ?? c.basis}`}
                      {c.minChargeMinor !== null ? ` · min ${formatMoney(c.minChargeMinor, c.currency)}` : ''}
                    </td>
                    <td>{VAT[c.vatCategory] ?? c.vatCategory}</td>
                    <td>
                      {canEdit ? (
                        <span className="set-row-actions">
                          <a className="lnk" href={`/app/settings/local-charges?charge=${c.id}#charge-form`}>
                            Edit
                            <span className="sr-only">
                              {' '}
                              {c.name} at {c.locationCode}
                            </span>
                          </a>
                          <form action={deleteLocalChargeAction}>
                            <input type="hidden" name="id" value={c.id} />
                            {actingAs ? <input type="hidden" name="operatorConfirmed" value="true" /> : null}
                            <ConfirmButton
                              variant="ghost"
                              size="sm"
                              aria-label={`Delete ${c.name} at ${c.locationCode}`}
                              title={`Delete ${c.name} at ${c.locationCode}?`}
                              description="New quotes no longer include it. Quotes already sent are not changed. This cannot be undone."
                            >
                              Delete
                            </ConfirmButton>
                          </form>
                        </span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SettingsSection>
      ))}
    </SettingsFrame>
  );
}
