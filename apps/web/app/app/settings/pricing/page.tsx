import {
  DATA_LOCATION_STATEMENT,
  NOTHING_LEAVES_STATEMENT,
  NOTHING_LEAVES_UNLESS_POLICY,
} from '@marsa/core/copy';
import { isRoleInPackage } from '@marsa/core/crew';
import { canEditSettings } from '@marsa/core/roles';
import { memoryRepo, organizationsRepo, pricingRepo, usersRepo } from '@marsa/db';
import { Badge, Button, ConfirmButton, Switch } from '@marsa/ui';
import type { Metadata } from 'next';
import { requireAppUser } from '@/lib/session';
import { shellData } from '../../_shell/data';
import { ProposalActions } from '../../crew/[roleKey]/forms';
import { SettingsFrame, visibleSections } from '../_components/frame';
import { SettingsSection, SwitchRow } from '../_components/rows';
import { deleteMarginRuleAction } from './actions';
import { MarginRuleForm, PricingForm } from './forms';

export const metadata: Metadata = { title: 'Pricing rules' };

const MODE: Record<string, string> = { air: 'Air', sea_fcl: 'Sea FCL', sea_lcl: 'Sea LCL', road: 'Road' };
const SHOWN_RULES = 5;
const LOCKED_REASON = 'Locked. Only your Marsa operator can unlock this, after your go-live review.';

/** Settings › Pricing rules (design/screens/Settings): the screen the design draws; every section follows it. */
export default async function PricingSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const sp = await searchParams;
  // Its own path first, so a signed-out visit returns here after signing in.
  await requireAppUser('/app/settings/pricing');
  const { user, scope, tenant, rules } = await shellData();
  const pricing = isRoleInPackage('pricing_officer', tenant.package);
  const [marginRules, customers, team, proposals, learned] = await Promise.all([
    pricingRepo.listMarginRules(scope),
    organizationsRepo.listOrganizations(scope, { kind: 'customer' }),
    usersRepo.listUsers(scope),
    pricing ? memoryRepo.proposals(scope, 'pricing_officer') : Promise.resolve([]),
    pricing ? memoryRepo.rulesOf(scope, 'pricing_officer') : Promise.resolve([]),
  ]);
  const canEdit = canEditSettings(user, 'sales');
  const canDecide = user.role === 'owner' || user.role === 'manager' || user.operator !== null;
  const actingAs = user.operator ? user.name : null;
  const canAudit = visibleSections({ user, tenant }).some((s) => s.key === 'audit');
  const p = rules.pricing;
  const a = rules.approvals;
  const approverRole = a.belowMinimumMarginRequires;
  const approvers = team.filter((u) => u.isActive && u.role === approverRole).map((u) => u.name);
  const approverNames = approvers.length
    ? approvers.join(', ')
    : approverRole === 'owner'
      ? 'No owner in the team yet'
      : 'No manager in the team yet';
  const editing = sp.rule ? marginRules.find((r) => r.id === sp.rule) : undefined;
  const adding = sp.rule === 'new';
  const allRules = sp.rules === 'all';
  const customerRuleCount = marginRules.filter((r) => r.scope === 'customer').length;
  const shownRules = allRules ? marginRules : marginRules.slice(0, SHOWN_RULES);
  const target = (r: (typeof marginRules)[number]) =>
    r.scope === 'customer'
      ? (r.customerName ?? 'Customer')
      : r.scope === 'lane'
        ? `${r.originCode} → ${r.destinationCode}${r.customerName ? ` · ${r.customerName}` : ''}`
        : r.scope === 'mode'
          ? (MODE[r.mode ?? ''] ?? 'Mode')
          : 'Everything else';
  const activeRules = learned.filter((r) => r.active).slice(0, 3);
  const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: tenant.timezone });
  const unlocked = a.policies.allowPolicyApprovals;
  const policy = (on: boolean) => (unlocked ? (on ? 'On' : 'Off') : 'Locked');
  // Only the operator changes these, locked or not (D7); clients read them here and on Approval limits.
  const reason = unlocked ? 'Your Marsa operator changes this.' : LOCKED_REASON;
  const policiesOn =
    unlocked &&
    (a.policies.autoSendRoutineChases ||
      a.policies.autoPostCleanInvoices ||
      a.policies['concierge.autoReplyStatus']);
  const lowMarginLabel = `Quotes below the minimum margin go to ${approverRole === 'owner' ? 'the owner' : 'a manager'}`;

  return (
    <SettingsFrame section="pricing">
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
        managers={approverNames}
        approverRole={approverRole}
        canEdit={canEdit}
        actingAs={actingAs}
      />

      <SettingsSection
        id="rules"
        title="Customer-specific rules"
        meta={`${customerRuleCount} ${customerRuleCount === 1 ? 'customer has' : 'customers have'} their own margin. The most specific rule wins: lane, then customer, then mode, then the default.`}
        action={
          canEdit && !adding ? (
            <Button href="/app/settings/pricing?rule=new#rules" size="sm">
              Add a rule
            </Button>
          ) : null
        }
      >
        {canEdit && (adding || editing) ? (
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
            submitLabel={editing ? 'Save the rule' : 'Add the rule'}
          />
        ) : null}
        {marginRules.length === 0 ? (
          <p className="meta">
            No margin rules yet: quotes use the default margin of {p.defaultMarkupPercent}%.
          </p>
        ) : (
          <div className="panel tbl-wrap" tabIndex={0} role="group" aria-label="Margin rules">
            <table className="tbl">
              <caption className="sr-only">Margin rules</caption>
              <thead>
                <tr>
                  <th scope="col">Applies to</th>
                  <th scope="col">Margin</th>
                  <th scope="col">Minimum margin</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shownRules.map((r) => (
                  <tr key={r.id}>
                    <td className="strong">{target(r)}</td>
                    <td className="num">{r.markupValue}%</td>
                    <td className={r.floorPercent === null ? 'c-muted' : 'num'}>
                      {r.floorPercent === null ? '—' : `${r.floorPercent}%`}
                    </td>
                    <td>
                      {canEdit ? (
                        <span className="set-row-actions">
                          <a className="lnk" href={`/app/settings/pricing?rule=${r.id}#rules`}>
                            Edit<span className="sr-only"> the rule for {target(r)}</span>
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
                {marginRules.length > SHOWN_RULES && !allRules ? (
                  <tr>
                    <td colSpan={4}>
                      <a className="lnk" href="/app/settings/pricing?rules=all#rules">
                        Show the other {marginRules.length - SHOWN_RULES} rules
                      </a>
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        )}
      </SettingsSection>

      {pricing ? (
        <SettingsSection
          title="Learned from your team"
          meta="When your staff correct drafts the same way, the Pricing Officer suggests a rule. Rules change wording and order only, never prices."
          action={
            <a href="/app/crew/pricing_officer?tab=learned" className="lnk">
              All rules
            </a>
          }
        >
          {proposals.length === 0 && activeRules.length === 0 ? (
            <p className="meta">Nothing learned yet.</p>
          ) : (
            <div className="panel">
              {proposals.map((r) => (
                <div key={r.id} className="set-rule" aria-label="Learned rule to confirm" role="group">
                  <div className="set-rule-main">
                    <span className="set-rule-title">
                      <Badge tone="accent">To confirm</Badge>
                      {r.title}
                    </span>
                    {r.evidence ? <span className="meta">{r.evidence.replace(/\.$/, '')}</span> : null}
                  </div>
                  <ProposalActions
                    id={r.id}
                    instruction={r.instruction ?? ''}
                    actingAs={actingAs}
                    canDecide={canDecide}
                    compact
                  />
                </div>
              ))}
              {activeRules.map((r) => (
                <div key={r.id} className="set-rule">
                  <span>{r.title}</span>
                  <span className="meta">
                    {[
                      r.confirmedAt ? `Since ${day.format(r.confirmedAt)}` : null,
                      r.confirmedByName?.split(' ')[0],
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </SettingsSection>
      ) : null}

      <SettingsSection
        title="What needs a person"
        meta={policiesOn ? NOTHING_LEAVES_UNLESS_POLICY : NOTHING_LEAVES_STATEMENT}
        action={
          <a href="/app/settings/approvals" className="lnk">
            Approval limits
          </a>
        }
      >
        <SwitchRow
          label="Every quote to a customer"
          help="A person approves each quote before it is sent"
          lock="Always on"
        >
          <Switch label="Every quote to a customer" checked disabled />
        </SwitchRow>
        <SwitchRow label={lowMarginLabel} help={approverNames} lock="Always on">
          <Switch label={lowMarginLabel} checked disabled />
        </SwitchRow>
      </SettingsSection>

      <SettingsSection
        title="Sending without approval"
        locked={!unlocked}
        meta={
          unlocked
            ? 'Unlocked by your operator after the go-live review. Your operator switches each one on or off.'
            : 'Locked. Available after your go-live review. Only your Marsa operator can unlock this.'
        }
      >
        <SwitchRow
          label="Let the Shipment Controller send routine chases itself"
          help={
            a.policies.autoSendRoutineChases
              ? 'On: first chases to people on file go out by policy'
              : 'Off: a person approves each document chase to shippers and partners'
          }
          lock={policy(a.policies.autoSendRoutineChases)}
        >
          <Switch
            label="Let the Shipment Controller send routine chases itself"
            checked={a.policies.autoSendRoutineChases}
            disabled
            disabledReason={reason}
          />
        </SwitchRow>
        <SwitchRow
          label="Post invoices that pass every check without review"
          help={
            a.policies.autoPostCleanInvoices
              ? 'On: a clean batch within the staff limit posts by policy'
              : 'Off: your accounts team approves each batch'
          }
          lock={policy(a.policies.autoPostCleanInvoices)}
        >
          <Switch
            label="Post invoices that pass every check without review"
            checked={a.policies.autoPostCleanInvoices}
            disabled
            disabledReason={reason}
          />
        </SwitchRow>
        <SwitchRow
          label="Answer status questions on WhatsApp day and night"
          help={
            a.policies['concierge.autoReplyStatus']
              ? 'On: status answers to known contacts about their own shipment go out in fixed wording'
              : 'Off: staff approve every reply the Customer Service Officer drafts'
          }
          lock={policy(a.policies['concierge.autoReplyStatus'])}
        >
          <Switch
            label="Answer status questions on WhatsApp day and night"
            checked={a.policies['concierge.autoReplyStatus']}
            disabled
            disabledReason={reason}
          />
        </SwitchRow>
      </SettingsSection>

      <section className="set-sec set-foot" aria-label="Your data">
        <span>{DATA_LOCATION_STATEMENT} Every action is logged.</span>
        {canAudit ? (
          <a href="/app/settings/audit" className="lnk">
            View audit log
          </a>
        ) : null}
      </section>
    </SettingsFrame>
  );
}
