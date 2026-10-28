'use client';

import { Button, Label, Textarea } from '@marsa/ui/legacy';
import { useActionState } from 'react';
import { verifyDocumentAction, waiveRequirementAction, type DocumentActionState } from './actions';

const initial: DocumentActionState = { error: null };

function Problem({ state }: { state: DocumentActionState }) {
  return state.error ? (
    <span className="m-field-error" role="alert">
      {state.error}
    </span>
  ) : null;
}

/** "Mark verified": a person confirms what the Documentation Officer read. */
function OperatorConfirm({ actingAs }: { actingAs: string | null }) {
  return actingAs ? (
    <label className="m-cluster" style={{ gap: 8, fontSize: 13 }}>
      <input type="checkbox" name="operatorConfirmed" value="true" required />I am deciding as {actingAs}
    </label>
  ) : null;
}

export function VerifyButton({
  shipmentRef,
  id,
  actingAs,
}: {
  shipmentRef: string;
  id: string;
  actingAs: string | null;
}) {
  const [state, action, pending] = useActionState(verifyDocumentAction, initial);
  return (
    <form action={action} className="m-cluster" style={{ gap: 8 }}>
      <input type="hidden" name="ref" value={shipmentRef} />
      <input type="hidden" name="id" value={id} />
      <OperatorConfirm actingAs={actingAs} />
      <Button type="submit" variant="primary" loading={pending}>
        Mark verified
      </Button>
      <Problem state={state} />
    </form>
  );
}

/** "Not needed": waives a missing document with a reason; it is never chased again. */
export function WaiveForm({
  shipmentRef,
  id,
  actingAs,
}: {
  shipmentRef: string;
  id: string;
  actingAs: string | null;
}) {
  const [state, action, pending] = useActionState(waiveRequirementAction, initial);
  return (
    <form action={action} className="m-stack" style={{ gap: 8 }}>
      <input type="hidden" name="ref" value={shipmentRef} />
      <input type="hidden" name="id" value={id} />
      <Label label="Not needed for this shipment?" help="Say why; the Shipment Controller stops chasing it.">
        <Textarea
          name="reason"
          rows={2}
          maxLength={500}
          required
          placeholder="Shipper sends the original by courier"
        />
      </Label>
      <div className="m-cluster" style={{ gap: 8, justifyContent: 'flex-end' }}>
        <OperatorConfirm actingAs={actingAs} />
        <Problem state={state} />
        <Button type="submit" variant="secondary" loading={pending}>
          Mark not needed
        </Button>
      </div>
    </form>
  );
}
