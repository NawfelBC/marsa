import { formatMoney } from '@marsa/core/format';
import { canEditSettings } from '@marsa/core/roles';
import { organizationsRepo, pricingRepo, tenantsRepo } from '@marsa/db';
import { Card, CardHeader, EmptyState, ConfirmButton } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { requireAppUser } from '@/lib/session';
import { SettingsFrame } from '../_components/frame';
import { deleteMarginRuleAction } from './actions';
import { MarginRuleForm, PricingForm } from './forms';

export const metadata: Metadata = { title: 'Pricing and margins' };

const MODE: Record<string, string> = { air: 'Air', sea_fcl: 'Sea FCL', sea_lcl: 'Sea LCL', road: 'Road' };

export default async function PricingSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const sp = await searchParams;
  const { user, scope } = await requireAppUser('/app/settings/pricing');
  const [rules, tenant, marginRules, customers] = await Promise.all([
    tenantsRepo.getRules(scope),
    tenantsRepo.getTenant(scope),
    pricingRepo.listMarginRules(scope),
    organizationsRepo.listOrganizations(scope, { kind: 'customer' }),
  ]);
  const canEdit = canEditSettings(user, 'sales');
  const actingAs = user.operator ? user.name : null;
  const customerRules = marginRules.filter((r) => r.scope !== 'default');
  const editing = sp.rule ? marginRules.find((r) => r.id === sp.rule) : undefined;
  const p = rules.pricing;
  const target = (r: (typeof marginRules)[number]) =>
    r.scope === 'customer'
      ? (r.customerName ?? 'Customer')
      : r.scope === 'lane'
        ? `${r.originCode} → ${r.destinationCode}${r.customerName ? ` · ${r.customerName}` : ''}`
        : r.scope === 'mode'
          ? (MODE[r.mode ?? ''] ?? 'Mode')
          : 'Everything else';
  // The mockup's worked example, on the company's own default margin.
  const exampleCost = 510_200;
  const exampleMarkup = Math.round((exampleCost * p.defaultMarkupPercent) / 10_000) * 100;
  const example = `${p.defaultMarkupPercent}% on ${formatMoney(exampleCost, tenant.currency)} is ${formatMoney(
    exampleMarkup,
    tenant.currency,
  )}`;
  return (
    <SettingsFrame
      section="pricing"
      title="Pricing and margins"
      sub="Used by the Pricing Officer on every quote. Every change is logged and applies to the next quote."
    >
      <Card as="section" aria-label="Pricing and margins">
        <CardHeader title="Pricing and margins" subtitle={`Margins are markup on cost (${example})`} />
        <PricingForm
          values={{
            defaultMarkupPercent: p.defaultMarkupPercent,
            minimumMarginPercent: p.minimumMarginPercent,
            roundSellTo: p.roundSellTo,
            quoteValidityDays: p.quoteValidityDays,
            defaultOptionOrder: p.defaultOptionOrder,
            allInWording: p.allInWording,
            manualDestinations: p.manualDestinations.join(', '),
            currency: tenant.currency,
          }}
          canEdit={canEdit}
          actingAs={actingAs}
        />
      </Card>
      <Card as="section" aria-label="Customer-specific rules">
        <CardHeader
          title="Customer-specific rules"
          subtitle={`${customerRules.filter((r) => r.scope === 'customer').length} customers have their own margin. The most specific rule wins: lane, then customer, then mode, then the default.`}
        />
        {marginRules.length === 0 ? (
          <EmptyState title="No margin rules yet">
            Quotes use the default margin of {p.defaultMarkupPercent}%.
          </EmptyState>
        ) : (
          <div className="m-tablewrap" tabIndex={0}>
            <table className="m-table st-rows">
              <caption className="m-sr">Margin rules</caption>
              <thead>
                <tr>
                  <th scope="col">Applies to</th>
                  <th scope="col">Margin</th>
                  <th scope="col">Floor</th>
                  <th scope="col">
                    <span className="m-sr">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {marginRules.map((r) => (
                  <tr key={r.id}>
                    <td>{target(r)}</td>
                    <td className="m-num" data-label="Margin">
                      {r.markupValue}%
                    </td>
                    <td className="m-num" data-label="Floor">
                      {r.floorPercent === null ? '—' : `${r.floorPercent}%`}
                    </td>
                    <td>
                      {canEdit ? (
                        <span className="m-cluster" style={{ gap: 6, justifyContent: 'flex-end' }}>
                          <a
                            className="m-btn m-btn--ghost m-btn--sm"
                            href={`/app/settings/pricing?rule=${r.id}#rule-form`}
                          >
                            Edit
                          </a>
                          <form action={deleteMarginRuleAction}>
                            <input type="hidden" name="id" value={r.id} />
                            {actingAs ? <input type="hidden" name="operatorConfirmed" value="true" /> : null}
                            <ConfirmButton
                              variant="ghost"
                              size="sm"
                              aria-label={`Delete the rule for ${target(r)}`}
                              title={`Delete the margin rule for ${target(r)}?`}
                              description="New quotes no longer use it. Quotes already sent are not changed. This cannot be undone."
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
        )}
        {canEdit ? (
          <div id="rule-form" className="m-inset" style={{ padding: 16, marginTop: 12 }}>
            <MarginRuleForm
              key={editing?.id ?? 'new'}
              rule={
                editing
                  ? {
                      id: editing.id,
                      scope: editing.scope,
                      mode: editing.mode,
                      customerId: editing.customerId,
                      originCode: editing.originCode,
                      destinationCode: editing.destinationCode,
                      markupValue: editing.markupValue,
                      floorPercent: editing.floorPercent,
                      priority: editing.priority,
                    }
                  : {
                      id: null,
                      scope: 'customer',
                      mode: null,
                      customerId: null,
                      originCode: null,
                      destinationCode: null,
                      markupValue: p.defaultMarkupPercent,
                      floorPercent: null,
                      priority: 0,
                    }
              }
              customers={customers.map((c) => ({ id: c.id, name: c.name }))}
              actingAs={actingAs}
              submitLabel={editing ? 'Save the rule' : 'Add a rule'}
            />
          </div>
        ) : null}
      </Card>
    </SettingsFrame>
  );
}
