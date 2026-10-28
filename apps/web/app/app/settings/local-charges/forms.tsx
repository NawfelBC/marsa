'use client';

import { Button, Chip, Input, Label, Select, Switch } from '@marsa/ui/legacy';
import { useActionState } from 'react';
import { saveLocalChargeAction, type ChargeState } from './actions';

export interface ChargeValues {
  id: string | null;
  locationCode: string;
  mode: string;
  direction: string;
  code: string;
  name: string;
  basis: string;
  amount: string;
  minCharge: string;
  /** Per container: the 40′ and 40′ HC prices when they differ from the amount (the 20′ price). */
  amount40: string;
  amount40hc: string;
  currency: string;
  vatCategory: string;
  active: boolean;
}

const MODES = [
  { value: 'air', label: 'Air' },
  { value: 'sea_fcl', label: 'Sea FCL' },
  { value: 'sea_lcl', label: 'Sea LCL' },
  { value: 'road', label: 'Road' },
];
const DIRECTIONS = [
  { value: 'export', label: 'Export' },
  { value: 'import', label: 'Import' },
  { value: 'cross_trade', label: 'Cross trade' },
];
const BASES = [
  { value: 'per_shipment', label: 'Per shipment' },
  { value: 'per_container', label: 'Per container' },
  { value: 'per_kg', label: 'Per kg' },
  { value: 'per_cbm', label: 'Per cbm' },
  { value: 'per_document', label: 'Per document' },
];
const VAT = [
  { value: 'standard', label: 'Standard (5%)' },
  { value: 'zero', label: 'Zero-rated' },
  { value: 'exempt', label: 'Exempt' },
  { value: 'out_of_scope', label: 'Out of scope' },
];

/** Add or change one local charge. */
export function ChargeForm({
  charge,
  actingAs,
  submitLabel,
}: {
  charge: ChargeValues;
  actingAs: string | null;
  submitLabel: string;
}) {
  const [state, action, pending] = useActionState<ChargeState, FormData>(saveLocalChargeAction, {
    error: null,
  });
  const err = (k: string) => state.fieldErrors?.[k];
  return (
    <form action={action} className="m-stack" style={{ gap: 12 }}>
      {charge.id ? <input type="hidden" name="id" value={charge.id} /> : null}
      <div className="st-fields">
        <Label label="Location (UN/LOCODE)" error={err('locationCode')}>
          <Input
            name="locationCode"
            defaultValue={charge.locationCode}
            placeholder="AEJEA"
            maxLength={5}
            required
          />
        </Label>
        <Label label="Mode">
          <Select name="mode" defaultValue={charge.mode} options={MODES} />
        </Label>
        <Label label="Direction">
          <Select name="direction" defaultValue={charge.direction} options={DIRECTIONS} />
        </Label>
        <Label label="Code" error={err('code')}>
          <Input name="code" defaultValue={charge.code} placeholder="THC" maxLength={30} required />
        </Label>
        <Label label="Name" error={err('name')}>
          <Input
            name="name"
            defaultValue={charge.name}
            placeholder="Terminal handling"
            maxLength={120}
            required
          />
        </Label>
        <Label label="Basis">
          <Select name="basis" defaultValue={charge.basis} options={BASES} />
        </Label>
        <Label label="Amount" error={err('amount')}>
          <Input name="amount" defaultValue={charge.amount} inputMode="decimal" required />
        </Label>
        <Label label="40′ amount" error={err('amount40')} help="Per container, if not the same">
          <Input name="amount40" defaultValue={charge.amount40} inputMode="decimal" />
        </Label>
        <Label label="40′ HC amount" error={err('amount40hc')} help="Per container, if not the same">
          <Input name="amount40hc" defaultValue={charge.amount40hc} inputMode="decimal" />
        </Label>
        <Label label="Minimum" error={err('minCharge')} help="Optional">
          <Input name="minCharge" defaultValue={charge.minCharge} inputMode="decimal" />
        </Label>
        <Label label="Currency" error={err('currency')}>
          <Input name="currency" defaultValue={charge.currency} maxLength={3} required />
        </Label>
        <Label label="VAT">
          <Select name="vatCategory" defaultValue={charge.vatCategory} options={VAT} />
        </Label>
      </div>
      <div className="m-cluster" style={{ gap: 10, justifyContent: 'space-between' }}>
        <Switch name="active" label="Active" showLabel defaultChecked={charge.active} />
        <span className="m-cluster" style={{ gap: 10 }}>
          {actingAs ? (
            <label className="m-cluster" style={{ gap: 6, fontSize: 12.5 }}>
              <input type="checkbox" name="operatorConfirmed" value="true" required />
              As {actingAs}
            </label>
          ) : null}
          {state.error ? (
            <span className="m-field-error" role="alert">
              {state.error}
            </span>
          ) : state.done ? (
            <Chip tone="ok" role="status">
              {state.done}
            </Chip>
          ) : null}
          <Button type="submit" variant="secondary" loading={pending}>
            {submitLabel}
          </Button>
        </span>
      </div>
    </form>
  );
}
