'use client';

import { Button, ConfirmButton, Dialog, Input, Label, useToast } from '@marsa/ui';
import { useActionState, useEffect, useState } from 'react';
import { dismissEmailAction, linkEmailAction, retryEmailAction, type LinkState } from './actions';

const initial: LinkState = { ok: false, message: null };

function useResultToast(state: LinkState) {
  const { toast } = useToast();
  useEffect(() => {
    if (state.message) toast({ tone: state.ok ? 'ok' : 'crit', title: state.message });
  }, [state, toast]);
}

export interface LinkCandidate {
  id: string;
  ref: string;
  detail: string;
}

export function LinkEmailForm({
  id,
  candidates,
  current,
  refPrefix,
  view,
}: {
  id: string;
  candidates: LinkCandidate[];
  current: string | null;
  /** The tenant's shipment prefix, for the placeholder ("KCS-…"). */
  refPrefix: string;
  /** The inbox view the email was opened from: the page keeps it after the link. */
  view: string;
}) {
  const [state, action, pending] = useActionState(linkEmailAction, initial);
  // Controlled: React resets a form after its action, and a refused link must keep the choice.
  const [chosen, setChosen] = useState('');
  const [ref, setRef] = useState('');
  useResultToast(state);
  return (
    <form action={action} className="stack" style={{ gap: 12 }}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="view" value={view} />
      {candidates.length > 0 ? (
        <fieldset className="inb-pick">
          <legend className="meta">Open shipments of this sender</legend>
          {candidates.map((c) => (
            <label key={c.id} className="inb-pick-row">
              <input
                type="radio"
                name="shipmentId"
                value={c.id}
                checked={chosen === c.id}
                disabled={c.id === current}
                onChange={() => {
                  setChosen(c.id);
                  setRef('');
                }}
              />
              <span className="mono">{c.ref}</span>
              <span className="meta">{c.detail}</span>
            </label>
          ))}
        </fieldset>
      ) : null}
      <Label label="Or type the shipment reference">
        <Input
          name="ref"
          value={ref}
          placeholder={`${refPrefix}-…`}
          autoComplete="off"
          onChange={(e) => {
            setRef(e.target.value);
            if (e.target.value) setChosen('');
          }}
        />
      </Label>
      <div>
        <Button type="submit" variant="primary" loading={pending} disabled={!chosen && !ref.trim()}>
          {current ? 'Move to this shipment' : 'Link to shipment'}
        </Button>
      </div>
    </form>
  );
}

/**
 * "Link to another shipment" on a linked email, "Link to a shipment" on one that is not (a mis-clicked "Not
 * about a shipment" stays undoable): the same form, in a dialog.
 */
export function RelinkButton(props: Parameters<typeof LinkEmailForm>[0]) {
  const [open, setOpen] = useState(false);
  const label = props.current ? 'Link to another shipment' : 'Link to a shipment';
  return (
    <>
      <Button variant="ghost" onClick={() => setOpen(true)}>
        {label}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={label}
        description="The email moves to the shipment you pick. Your choice teaches the crew for this sender."
      >
        <LinkEmailForm {...props} />
      </Dialog>
    </>
  );
}

export function DismissEmailButton({ id, view }: { id: string; view: string }) {
  const [state, action, pending] = useActionState(dismissEmailAction, initial);
  useResultToast(state);
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="view" value={view} />
      <ConfirmButton
        variant="ghost"
        loading={pending}
        title="Not about a shipment?"
        description="The email leaves the review list and nothing is linked or drafted from it."
        confirmLabel="Yes, not about a shipment"
      >
        Not about a shipment
      </ConfirmButton>
    </form>
  );
}

export function RetryEmailButton({ id }: { id: string }) {
  const [state, action, pending] = useActionState(retryEmailAction, initial);
  useResultToast(state);
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      <Button type="submit" loading={pending} disabled={state.ok}>
        Try the crew again
      </Button>
    </form>
  );
}
