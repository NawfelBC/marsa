'use client';

import { Button, Label, Select, StatusDot, Textarea } from '@marsa/ui';
import { useActionState, useState } from 'react';
import {
  addReplyAction,
  changeContactAction,
  getFreshRatesAction,
  useOfferAction,
  type ProcurementState,
} from './procurement-actions';

const initial: ProcurementState = { error: null };

function Outcome({ state }: { state: ProcurementState }) {
  if (state.done)
    return (
      <span role="status">
        <StatusDot tone="ok">{state.done}</StatusDot>
      </span>
    );
  if (state.error)
    return (
      <span className="ap-err" role="alert">
        {state.error}
      </span>
    );
  return null;
}

function ActingAs({ actingAs }: { actingAs: string | null }) {
  return actingAs ? (
    <label className="check">
      <input type="checkbox" name="operatorConfirmed" value="true" required />I am doing this as {actingAs}
    </label>
  ) : null;
}

/** "Get fresh rates" (M15): the Procurement Officer asks the suppliers for this quote's lane. */
export function GetFreshRatesButton({
  quoteId,
  actingAs,
  again = false,
}: {
  quoteId: string;
  actingAs: string | null;
  again?: boolean;
}) {
  const [state, action, pending] = useActionState(getFreshRatesAction, initial);
  return (
    <form action={action} className="stack" style={{ gap: 8 }}>
      <input type="hidden" name="quoteId" value={quoteId} />
      <ActingAs actingAs={actingAs} />
      <div>
        <Button
          type="submit"
          variant={again ? 'secondary' : 'primary'}
          loading={pending}
          disabled={state.done !== undefined}
        >
          {again ? 'Ask suppliers again' : 'Get fresh rates'}
        </Button>
      </div>
      <Outcome state={state} />
    </form>
  );
}

/** "Use this offer": the quote is priced from this supplier's offer instead of the recommended one. */
export function UseOfferButton({
  quoteId,
  rateRequestId,
  responseId,
  actingAs,
}: {
  quoteId: string;
  rateRequestId: string;
  responseId: string;
  actingAs: string | null;
}) {
  const [state, action, pending] = useActionState(useOfferAction, initial);
  return (
    <form action={action} className="stack" style={{ gap: 6 }}>
      <input type="hidden" name="quoteId" value={quoteId} />
      <input type="hidden" name="rateRequestId" value={rateRequestId} />
      <input type="hidden" name="responseId" value={responseId} />
      <ActingAs actingAs={actingAs} />
      <div>
        <Button
          type="submit"
          size="sm"
          variant="secondary"
          loading={pending}
          disabled={state.done !== undefined}
        >
          Use this offer
        </Button>
      </div>
      <Outcome state={state} />
    </form>
  );
}

/**
 * "Add reply" (M15): a supplier's answer that came on WhatsApp, pasted or as a screenshot. It is read
 * like an email reply and shown with "Added by hand".
 */
export function AddReplyForm({
  quoteId,
  rateRequestId,
  suppliers,
  actingAs,
}: {
  quoteId: string;
  rateRequestId: string;
  suppliers: Array<{ id: string; name: string }>;
  actingAs: string | null;
}) {
  const [state, action, pending] = useActionState(addReplyAction, initial);
  // One key per form: a double click stores one reply.
  const [requestKey] = useState(() => crypto.randomUUID());
  return (
    <details className="panel pad">
      <summary>
        <strong>Add a reply that came by WhatsApp</strong>
      </summary>
      <form action={action} className="stack" style={{ gap: 10, marginTop: 10 }}>
        <input type="hidden" name="quoteId" value={quoteId} />
        <input type="hidden" name="rateRequestId" value={rateRequestId} />
        <input type="hidden" name="requestKey" value={requestKey} />
        <Label label="Supplier">
          <Select
            name="partnerId"
            defaultValue={suppliers[0]?.id}
            options={suppliers.map((s) => ({ value: s.id, label: s.name }))}
          />
        </Label>
        <Label label="Their message" help="Paste the WhatsApp text as it is, prices and all">
          <Textarea name="text" rows={5} placeholder="Paste the supplier’s message here" />
        </Label>
        <Label label="Or a screenshot" help="PNG, JPG or PDF, up to 10 MB">
          <input name="screenshot" type="file" accept="image/png,image/jpeg,image/webp,application/pdf" />
        </Label>
        <ActingAs actingAs={actingAs} />
        <div>
          <Button type="submit" variant="primary" loading={pending} disabled={state.done !== undefined}>
            Add reply
          </Button>
        </div>
        <Outcome state={state} />
      </form>
    </details>
  );
}

/**
 * "Change contact" (B271): before the batch is approved, send a supplier's request to another of its
 * contacts, or pick one when none fitted the leg. The request is drafted again for them.
 */
export function ChangeContactForm({
  quoteId,
  partnerId,
  supplierName,
  current,
  options,
  actingAs,
}: {
  quoteId: string;
  partnerId: string;
  supplierName: string;
  current: string | null;
  options: Array<{ id: string; name: string; email: string }>;
  actingAs: string | null;
}) {
  const [state, action, pending] = useActionState(changeContactAction, initial);
  const others = options.filter((o) => o.id !== current);
  if (others.length === 0) return null;
  return (
    <form action={action} className="stack" style={{ gap: 6 }}>
      <input type="hidden" name="quoteId" value={quoteId} />
      <input type="hidden" name="partnerId" value={partnerId} />
      <Label
        label={current ? `Send ${supplierName}'s request to` : `Pick a contact at ${supplierName}`}
        hideLabel
      >
        <Select
          name="contactId"
          defaultValue={others[0]!.id}
          options={others.map((o) => ({ value: o.id, label: `${o.name} · ${o.email}` }))}
        />
      </Label>
      <ActingAs actingAs={actingAs} />
      <div>
        <Button
          type="submit"
          size="sm"
          variant="secondary"
          loading={pending}
          disabled={state.done !== undefined}
        >
          {current ? 'Change contact' : 'Pick this contact'}
        </Button>
      </div>
      <Outcome state={state} />
    </form>
  );
}
