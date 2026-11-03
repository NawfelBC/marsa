'use client';

import { Button, DateInput, Input, Label, Select } from '@marsa/ui';
import { useActionState } from 'react';
import { createShipmentAction, type NewShipmentState } from './actions';

const MODES = [
  { value: 'sea_fcl', label: 'Sea · FCL' },
  { value: 'sea_lcl', label: 'Sea · LCL' },
  { value: 'air', label: 'Air' },
  { value: 'road', label: 'Road' },
];
const EQUIPMENT = [
  { value: '20GP', label: "20' standard" },
  { value: '40GP', label: "40' standard" },
  { value: '40HC', label: "40' high cube" },
  { value: '45HC', label: "45' high cube" },
  { value: '20RF', label: "20' reefer" },
  { value: '40RF', label: "40' reefer" },
  { value: '20OT', label: "20' open top" },
  { value: '40OT', label: "40' open top" },
  { value: '20FR', label: "20' flat rack" },
  { value: '40FR', label: "40' flat rack" },
];
const DIRECTIONS = [
  { value: 'import', label: 'Import' },
  { value: 'export', label: 'Export' },
  { value: 'cross_trade', label: 'Cross trade' },
];

export function NewShipmentForm({ customers }: { customers: Array<{ value: string; label: string }> }) {
  const [state, action, pending] = useActionState<NewShipmentState, FormData>(createShipmentAction, {
    message: null,
  });
  const e = state.fieldErrors ?? {};
  // React resets the form after each submit; the submitted values come back as the new defaults.
  const v = (name: string, fallback = '') => state.values?.[name] ?? fallback;
  return (
    <form key={JSON.stringify(state.values ?? {})} action={action} className="form-cols" noValidate>
      <div className="form-main" role="group" aria-label="Shipment details">
        <fieldset className="fs">
          <legend>Customer and mode</legend>
          <Label label="Customer" error={e.customerId}>
            <Select
              name="customerId"
              options={customers}
              placeholder="Pick the customer"
              defaultValue={v('customerId')}
            />
          </Label>
          <div className="grid2">
            <Label label="Mode" error={e.mode}>
              <Select name="mode" options={MODES} defaultValue={v('mode', 'sea_fcl')} />
            </Label>
            <Label label="Direction" error={e.direction}>
              <Select name="direction" options={DIRECTIONS} defaultValue={v('direction', 'import')} />
            </Label>
          </div>
        </fieldset>
        <fieldset className="fs">
          <legend>Route</legend>
          <div className="grid2">
            <Label label="Origin" error={e.originName}>
              <Input name="originName" defaultValue={v('originName')} placeholder="e.g. Ningbo" />
            </Label>
            <Label label="Origin code" help="UN/LOCODE, like CNNGB" error={e.originCode}>
              <Input name="originCode" defaultValue={v('originCode')} autoComplete="off" />
            </Label>
            <Label label="Destination" error={e.destinationName}>
              <Input
                name="destinationName"
                defaultValue={v('destinationName')}
                placeholder="e.g. Jebel Ali"
              />
            </Label>
            <Label label="Destination code" help="UN/LOCODE, like AEJEA" error={e.destinationCode}>
              <Input name="destinationCode" defaultValue={v('destinationCode')} autoComplete="off" />
            </Label>
          </div>
        </fieldset>
        <fieldset className="fs">
          <legend>Dates</legend>
          <div className="grid2">
            <Label label="ETD" error={e.etd}>
              <DateInput name="etd" defaultValue={v('etd')} />
            </Label>
            <Label label="ETA" error={e.eta}>
              <DateInput name="eta" defaultValue={v('eta')} />
            </Label>
          </div>
        </fieldset>
        <fieldset className="fs">
          <legend>References and cargo</legend>
          <div className="grid2">
            <Label label="Booking number" error={e.bookingNo}>
              <Input name="bookingNo" defaultValue={v('bookingNo')} autoComplete="off" />
            </Label>
            <Label label="B/L number" error={e.mblNo}>
              <Input name="mblNo" defaultValue={v('mblNo')} autoComplete="off" />
            </Label>
            <Label label="AWB number" error={e.awbNo}>
              <Input name="awbNo" defaultValue={v('awbNo')} autoComplete="off" inputMode="numeric" />
            </Label>
            <Label label="Containers" help="Sea only; separate several with commas" error={e.containers}>
              <Input name="containers" defaultValue={v('containers')} autoComplete="off" />
            </Label>
            <Label label="Container type" error={e.equipment}>
              <Select
                name="equipment"
                options={EQUIPMENT}
                placeholder="Pick a type"
                defaultValue={v('equipment')}
              />
            </Label>
            <Label label="Commodity" error={e.commodity}>
              <Input name="commodity" defaultValue={v('commodity')} />
            </Label>
          </div>
        </fieldset>
        <div className="form-submit">
          {state.message ? (
            <span className="ap-err" role="alert">
              {state.message}
            </span>
          ) : null}
          <Button type="submit" variant="primary" size="lg" block loading={pending}>
            Create shipment
          </Button>
          <Button href="/app/shipments" variant="ghost" block>
            Cancel
          </Button>
        </div>
      </div>
      <aside className="form-aside">
        <section className="panel" aria-label="What happens next">
          <div className="kpi">
            <span className="meta">Document checklist</span>
            <span>Created from your requirement templates for this mode and direction.</span>
          </div>
          <div className="kpi">
            <span className="meta">Emails</span>
            <span>Your crew links emails about it to the shipment from now on.</span>
          </div>
        </section>
      </aside>
    </form>
  );
}
