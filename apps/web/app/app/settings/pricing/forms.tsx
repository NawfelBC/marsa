'use client';

import { Badge, Button, Input, InputWithSuffix, Label, Select, Switch } from '@marsa/ui';
import { useActionState, useState } from 'react';
import { FieldRow, SettingsSection, SwitchRow, ValueRow } from '../_components/rows';
import { SectionForm } from '../_components/section-form';
import { saveMarginRuleAction, savePricingAction, type PricingState } from './actions';

const initial: PricingState = { error: null };

export interface PricingValues {
  defaultMarkupPercent: number;
  minimumMarginPercent: number;
  roundSellTo: number;
  quoteValidityDays: number;
  defaultOptionOrder: 'fastest_first' | 'cheapest_first';
  allInWording: boolean;
  manualDestinations: string;
  currency: string;
}

/** The Pricing Officer's defaults (design/screens/Settings "Margins"), saved from the page header. */
export function PricingForm({
  values,
  managers,
  approverRole,
  canEdit,
  actingAs,
}: {
  values: PricingValues;
  /** Who approves quotes under the minimum ("Faisal Rahman, Reema Haddad"). */
  managers: string;
  /** Approvals settings › below the minimum margin: a manager or the owner. */
  approverRole: 'manager' | 'owner';
  canEdit: boolean;
  actingAs: string | null;
}) {
  return (
    <SectionForm
      action={savePricingAction}
      canEdit={canEdit}
      actingAs={actingAs}
      label="Pricing rules"
      readOnly="Only the owner or a sales manager can change pricing."
    >
      {({ v, on, err }) => (
        <>
          <SettingsSection
            title="Margins"
            meta="Used by the Pricing Officer on every quote. Prices always come from your rate sheets plus these rules."
          >
            <FieldRow
              label="Default margin"
              help="Added on top of the cost from the rate sheet"
              error={err('defaultMarkupPercent')}
            >
              <InputWithSuffix
                name="defaultMarkupPercent"
                suffix="%"
                defaultValue={v('defaultMarkupPercent', values.defaultMarkupPercent)}
                inputMode="decimal"
                disabled={!canEdit}
              />
            </FieldRow>
            <FieldRow
              label="Minimum margin"
              help={`Quotes below this go to ${approverRole === 'owner' ? 'the owner' : 'a manager'} before they can be sent`}
              error={err('minimumMarginPercent')}
            >
              <InputWithSuffix
                name="minimumMarginPercent"
                suffix="%"
                defaultValue={v('minimumMarginPercent', values.minimumMarginPercent)}
                inputMode="decimal"
                disabled={!canEdit}
              />
            </FieldRow>
            <ValueRow
              label={
                approverRole === 'owner' ? 'Owners for low-margin quotes' : 'Managers for low-margin quotes'
              }
              help="They approve quotes under the minimum"
            >
              {managers}
            </ValueRow>
            <FieldRow
              label="Round prices to"
              help="Applied to the final price shown to the customer"
              error={err('roundSellTo')}
            >
              <Select
                name="roundSellTo"
                defaultValue={v('roundSellTo', values.roundSellTo)}
                disabled={!canEdit}
                options={[1, 5, 10, 50].map((n) => ({ value: String(n), label: `${values.currency} ${n}` }))}
              />
            </FieldRow>
            <FieldRow
              label="Quote validity"
              help="How long a sent price stays valid"
              error={err('quoteValidityDays')}
            >
              <InputWithSuffix
                name="quoteValidityDays"
                suffix="days"
                defaultValue={v('quoteValidityDays', values.quoteValidityDays)}
                inputMode="numeric"
                disabled={!canEdit}
              />
            </FieldRow>
          </SettingsSection>
          <SettingsSection title="How quotes read" meta="Wording and order only; never the price.">
            <FieldRow
              label="Option order"
              help="Which option the customer sees first"
              error={err('defaultOptionOrder')}
            >
              <Select
                name="defaultOptionOrder"
                defaultValue={v('defaultOptionOrder', values.defaultOptionOrder)}
                disabled={!canEdit}
                options={[
                  { value: 'fastest_first', label: 'Fastest first' },
                  { value: 'cheapest_first', label: 'Cheapest first' },
                ]}
              />
            </FieldRow>
            <SwitchRow
              label="“All-in” next to every price"
              help="The reply says the price includes the charges listed"
            >
              <Switch
                name="allInWording"
                label="“All-in” next to every price"
                defaultChecked={on('allInWording', values.allInWording)}
                disabled={!canEdit}
              />
            </SwitchRow>
            <FieldRow
              label="Destinations priced by a person"
              help="UN/LOCODEs, separated by commas. Requests to these are handed to your team."
              error={err('manualDestinations')}
              wide
            >
              <Input
                name="manualDestinations"
                defaultValue={v('manualDestinations', values.manualDestinations)}
                placeholder="SAJED, IQBSR"
                autoCapitalize="characters"
                disabled={!canEdit}
              />
            </FieldRow>
          </SettingsSection>
        </>
      )}
    </SectionForm>
  );
}

export interface RuleValues {
  id: string | null;
  scope: 'default' | 'mode' | 'customer' | 'lane';
  mode: string | null;
  customerId: string | null;
  originCode: string | null;
  destinationCode: string | null;
  markupValue: number;
  floorPercent: number | null;
  priority: number;
}

/** Add or change a margin rule (Customer-specific rules › Add a rule / Edit). */
export function MarginRuleForm({
  rule,
  customers,
  actingAs,
  submitLabel,
}: {
  rule: RuleValues;
  customers: Array<{ id: string; name: string }>;
  actingAs: string | null;
  submitLabel: string;
}) {
  const [state, action, pending] = useActionState(saveMarginRuleAction, initial);
  const [scope, setScope] = useState(rule.scope);
  const err = (k: string) => state.fieldErrors?.[k];
  return (
    <form action={action} className="set-inset" aria-label={rule.id ? 'Change the rule' : 'Add a rule'}>
      {rule.id ? <input type="hidden" name="id" value={rule.id} /> : null}
      <div className="set-inset-fields">
        <Label label="Applies to">
          <Select
            name="scope"
            value={scope}
            onChange={(e) => setScope(e.target.value as RuleValues['scope'])}
            options={[
              { value: 'customer', label: 'A customer' },
              { value: 'lane', label: 'A lane' },
              { value: 'mode', label: 'A mode' },
              { value: 'default', label: 'Everything else (default)' },
            ]}
          />
        </Label>
        {scope === 'customer' || scope === 'lane' ? (
          <Label label="Customer" error={err('customerId')}>
            <Select
              name="customerId"
              defaultValue={rule.customerId ?? ''}
              placeholder={scope === 'lane' ? 'Any customer' : 'Choose…'}
              options={customers.map((c) => ({ value: c.id, label: c.name }))}
            />
          </Label>
        ) : null}
        {scope === 'mode' || scope === 'lane' ? (
          <Label label="Mode" error={err('mode')}>
            <Select
              name="mode"
              defaultValue={rule.mode ?? ''}
              placeholder={scope === 'lane' ? 'Any mode' : 'Choose…'}
              options={[
                { value: 'air', label: 'Air' },
                { value: 'sea_fcl', label: 'Sea FCL' },
                { value: 'sea_lcl', label: 'Sea LCL' },
                { value: 'road', label: 'Road' },
              ]}
            />
          </Label>
        ) : null}
        {scope === 'lane' ? (
          <>
            <Label label="From (UN/LOCODE)" error={err('originCode')}>
              <Input
                name="originCode"
                defaultValue={rule.originCode ?? ''}
                placeholder="AEDXB"
                maxLength={5}
              />
            </Label>
            <Label label="To (UN/LOCODE)" error={err('destinationCode')}>
              <Input
                name="destinationCode"
                defaultValue={rule.destinationCode ?? ''}
                placeholder="DEFRA"
                maxLength={5}
              />
            </Label>
          </>
        ) : null}
        <Label label="Margin" error={err('markupValue')}>
          <InputWithSuffix
            name="markupValue"
            suffix="%"
            defaultValue={rule.markupValue}
            inputMode="decimal"
            required
          />
        </Label>
        <Label label="Floor" error={err('floorPercent')} help="Optional">
          <InputWithSuffix
            name="floorPercent"
            suffix="%"
            defaultValue={rule.floorPercent ?? ''}
            inputMode="decimal"
          />
        </Label>
      </div>
      <input type="hidden" name="priority" value={rule.priority} />
      <div className="set-row-actions">
        {actingAs ? (
          <label className="set-as">
            <input type="checkbox" name="operatorConfirmed" value="true" required />
            As {actingAs}
          </label>
        ) : null}
        {state.error ? (
          <span className="err" role="alert">
            {state.error}
          </span>
        ) : state.done ? (
          <span role="status">
            <Badge tone="ok">{state.done}</Badge>
          </span>
        ) : null}
        <Button href="/app/settings/pricing" variant="ghost">
          Close
        </Button>
        <Button type="submit" variant="secondary" loading={pending}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
