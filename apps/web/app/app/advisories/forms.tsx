'use client';

import { Button, Label, StatusDot, Textarea } from '@marsa/ui';
import { useActionState, useState } from 'react';
import { addAdvisoryAction, draftNoticesAction, readAgainAction, type AdvisoryState } from './actions';

const initial: AdvisoryState = { error: null };

function Outcome({ state }: { state: AdvisoryState }) {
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

/** An advisory that did not come by email: its PDF from the carrier's site, or text from a portal. */
export function AddAdvisoryForm({ actingAs, open = false }: { actingAs: string | null; open?: boolean }) {
  const [state, action, pending] = useActionState(addAdvisoryAction, initial);
  // One key per form: a double click adds one advisory.
  const [requestKey] = useState(() => crypto.randomUUID());
  return (
    <details className="panel pad" open={open}>
      <summary>
        <strong>Add a carrier advisory</strong>
      </summary>
      <form action={action} className="stack" style={{ gap: 10, marginTop: 10 }}>
        <input type="hidden" name="requestKey" value={requestKey} />
        <Label
          label="The advisory’s text"
          help="Paste it as the carrier wrote it, amounts and dates included"
        >
          <Textarea name="text" rows={6} placeholder="Paste the carrier’s advisory here" />
        </Label>
        <Label label="Or its PDF" help="Up to 10 MB">
          <input name="file" type="file" accept="application/pdf" />
        </Label>
        <ActingAs actingAs={actingAs} />
        <div>
          <Button type="submit" variant="primary" loading={pending}>
            Read it
          </Button>
        </div>
        <Outcome state={state} />
      </form>
    </details>
  );
}

export function DraftNoticesButton({
  advisoryId,
  actingAs,
}: {
  advisoryId: string;
  actingAs: string | null;
}) {
  const [state, action, pending] = useActionState(draftNoticesAction, initial);
  return (
    <form action={action} className="stack" style={{ gap: 8 }}>
      <input type="hidden" name="advisoryId" value={advisoryId} />
      <ActingAs actingAs={actingAs} />
      <div>
        <Button type="submit" variant="primary" loading={pending} disabled={state.done !== undefined}>
          Draft notices and revised quotes
        </Button>
      </div>
      <Outcome state={state} />
    </form>
  );
}

export function ReadAgainButton({ advisoryId, actingAs }: { advisoryId: string; actingAs: string | null }) {
  const [state, action, pending] = useActionState(readAgainAction, initial);
  return (
    <form action={action} className="stack" style={{ gap: 8 }}>
      <input type="hidden" name="advisoryId" value={advisoryId} />
      <ActingAs actingAs={actingAs} />
      <div>
        <Button type="submit" variant="secondary" loading={pending} disabled={state.done !== undefined}>
          Read it again
        </Button>
      </div>
      <Outcome state={state} />
    </form>
  );
}
