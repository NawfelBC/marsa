'use client';

import { Button, ConfirmButton, Input, Label, Stack, useToast } from '@marsa/ui/legacy';
import { useActionState, useEffect, useState } from 'react';
import { dismissEmailAction, linkEmailAction, retryEmailAction, type LinkState } from './actions';

const initial: LinkState = { ok: false, message: null };

function useResultToast(state: LinkState) {
  const { toast } = useToast();
  useEffect(() => {
    if (state.message) toast({ tone: state.ok ? 'ok' : 'crit', title: state.message });
  }, [state, toast]);
}

export function LinkEmailForm({
  id,
  candidates,
  current,
  refPrefix,
}: {
  id: string;
  candidates: Array<{ id: string; ref: string; detail: string }>;
  current: string | null;
  /** The tenant's shipment prefix, for the placeholder ("KCS-…"). */
  refPrefix: string;
}) {
  const [state, action, pending] = useActionState(linkEmailAction, initial);
  // Controlled: React resets a form after its action, and a refused link must keep the choice.
  const [chosen, setChosen] = useState('');
  const [ref, setRef] = useState('');
  useResultToast(state);
  return (
    <form action={action} className="m-stack" style={{ gap: 12 }}>
      <input type="hidden" name="id" value={id} />
      {candidates.length > 0 ? (
        <fieldset className="m-stack" style={{ gap: 8, border: 0, padding: 0, margin: 0 }}>
          <legend className="m-label" style={{ marginBottom: 6 }}>
            Open shipments of this sender
          </legend>
          {candidates.map((c) => (
            <label key={c.id} className="m-cluster" style={{ gap: 8 }}>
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
              <span className="m-mono">{c.ref}</span>
              <span className="m-meta">{c.detail}</span>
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

export function DismissEmailButton({ id }: { id: string }) {
  const [state, action, pending] = useActionState(dismissEmailAction, initial);
  useResultToast(state);
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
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
      <Stack gap={6}>
        <Button type="submit" variant="secondary" loading={pending} disabled={state.ok}>
          Try the crew again
        </Button>
      </Stack>
    </form>
  );
}
