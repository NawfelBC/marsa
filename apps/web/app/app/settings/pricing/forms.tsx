'use client';

import { Button, Chip, InputWithSuffix, Label, Select, Switch } from '@marsa/ui/legacy';
import { useActionState, useState } from 'react';
import { saveMarginRuleAction, savePricingAction, type PricingState } from './actions';

const initial: PricingState = { error: null };

function Result({ state }: { state: PricingState }) {
  if (state.error) {
    return (
      <span className="m-field-error" role="alert">
        {state.error}
      </span>
    );
  }
  return state.done ? (
    <Chip tone="ok" role="status">
      {state.done}
    </Chip>
  ) : null;
}

function Confirm({ actingAs }: { actingAs: string | null }) {
  return actingAs ? (
    <label className="m-cluster" style={{ gap: 6, fontSize: 12.5 }}>
      <input type="checkbox" name="operatorConfirmed" value="true" required />
      As {actingAs}
    </label>
  ) : null;
}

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

/** The Pricing Officer's defaults (Settings mockup "Pricing and margins"). */
export function PricingForm({
  values,
  canEdit,
  actingAs,
}: {
  values: PricingValues;
  canEdit: boolean;
  actingAs: string | null;
}) {
  const [state, action, pending] = useActionState(savePricingAction, initial);
  const err = (k: string) => state.fieldErrors?.[k];
  // After a refusal the fields show what was sent; the key remounts them so the defaults apply.
  const sent = state.submitted;
  const v = (k: keyof PricingValues) => sent?.[k] ?? String(values[k]);
  return (
    <form key={sent ? JSON.stringify(sent) : 'saved'} action={action} className="m-stack" style={{ gap: 16 }}>
      <div className="st-fields">
        <Label label="Default margin" error={err('defaultMarkupPercent')}>
          <InputWithSuffix
            name="defaultMarkupPercent"
            suffix="%"
            defaultValue={v('defaultMarkupPercent')}
            inputMode="decimal"
            disabled={!canEdit}
          />
        </Label>
        <Label label="Minimum margin" error={err('minimumMarginPercent')} help="Below it, a manager approves">
          <InputWithSuffix
            name="minimumMarginPercent"
            suffix="%"
            defaultValue={v('minimumMarginPercent')}
            inputMode="decimal"
            disabled={!canEdit}
          />
        </Label>
        <Label label={`Round prices to`} error={err('roundSellTo')}>
          <Select
            name="roundSellTo"
            defaultValue={v('roundSellTo')}
            disabled={!canEdit}
            options={[1, 5, 10, 50].map((v) => ({ value: String(v), label: `${values.currency} ${v}` }))}
          />
        </Label>
        <Label label="Quotes valid for" error={err('quoteValidityDays')}>
          <InputWithSuffix
            name="quoteValidityDays"
            suffix="days"
            defaultValue={v('quoteValidityDays')}
            inputMode="numeric"
            disabled={!canEdit}
          />
        </Label>
        <Label label="Option order" error={err('defaultOptionOrder')}>
          <Select
            name="defaultOptionOrder"
            defaultValue={v('defaultOptionOrder')}
            disabled={!canEdit}
            options={[
              { value: 'fastest_first', label: 'Fastest first' },
              { value: 'cheapest_first', label: 'Cheapest first' },
            ]}
          />
        </Label>
        <Label
          label="Destinations priced by a person"
          error={err('manualDestinations')}
          help="UN/LOCODEs, separated by commas. Requests to these are handed to your team."
        >
          <input
            className="m-input"
            name="manualDestinations"
            defaultValue={v('manualDestinations')}
            placeholder="SAJED, IQBSR"
            autoCapitalize="characters"
            disabled={!canEdit}
          />
        </Label>
      </div>
      <div className="m-row">
        <div className="m-row-main">
          <span className="m-title" style={{ fontSize: 14 }}>
            “All-in” next to every price
          </span>
          <span className="m-desc">The reply says the price includes the charges listed</span>
        </div>
        <Switch
          name="allInWording"
          label="All-in wording"
          defaultChecked={sent ? sent.allInWording === 'on' : values.allInWording}
          disabled={!canEdit}
        />
      </div>
      {canEdit ? (
        <div className="m-cluster" style={{ gap: 10, justifyContent: 'flex-end' }}>
          <Confirm actingAs={actingAs} />
          <Result state={state} />
          <Button type="submit" variant="primary" loading={pending}>
            Save changes
          </Button>
        </div>
      ) : (
        <span className="m-meta">Only the owner or a sales manager can change pricing.</span>
      )}
    </form>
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

/** Add or change a margin rule (Customer-specific rules › Manage). */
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
    <form action={action} className="m-stack" style={{ gap: 12 }}>
      {rule.id ? <input type="hidden" name="id" value={rule.id} /> : null}
      <div className="st-fields">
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
              <input
                className="m-input"
                name="originCode"
                defaultValue={rule.originCode ?? ''}
                placeholder="AEDXB"
                maxLength={5}
              />
            </Label>
            <Label label="To (UN/LOCODE)" error={err('destinationCode')}>
              <input
                className="m-input"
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
      <div className="m-cluster" style={{ gap: 10, justifyContent: 'flex-end' }}>
        <Confirm actingAs={actingAs} />
        <Result state={state} />
        <Button type="submit" variant="secondary" loading={pending}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
