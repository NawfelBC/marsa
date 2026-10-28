'use client';

import { Badge, ConfirmButton } from '@marsa/ui';
import { useActionState, useState } from 'react';
import { bulkApproveAction, type BulkState } from '../actions';

// Several chases at once (02 §2.5.3, `approvals.bulkApproveKinds`): routine chases ticked and approved in
// one go; each is still its own decision.

const initial: BulkState = { error: null };

export function BulkChases({
  chases,
  actingAs,
}: {
  chases: Array<{ id: string; title: string; summary: string | null }>;
  actingAs: string | null;
}) {
  const [state, action, pending] = useActionState(bulkApproveAction, initial);
  const [ticked, setTicked] = useState<string[]>(chases.map((c) => c.id));
  return (
    <section className="panel pad bulk" aria-label="Chases to send">
      <form action={action} className="stack" style={{ gap: 10 }}>
        <fieldset className="ap-fieldset">
          <legend className="h2">{chases.length} chases ready to send</legend>
          {chases.map((c) => (
            <label key={c.id} className="check" style={{ alignItems: 'flex-start' }}>
              <input
                type="checkbox"
                name="id"
                value={c.id}
                checked={ticked.includes(c.id)}
                onChange={(e) =>
                  setTicked((t) => (e.target.checked ? [...t, c.id] : t.filter((id) => id !== c.id)))
                }
              />
              <span>
                {c.title}
                {c.summary ? <span className="c-muted"> · {c.summary}</span> : null}
              </span>
            </label>
          ))}
        </fieldset>
        <div className="cluster" style={{ gap: 10, justifyContent: 'flex-end' }}>
          {actingAs ? (
            <label className="check">
              <input type="checkbox" name="operatorConfirmed" value="true" required />
              <span>I am deciding as {actingAs}</span>
            </label>
          ) : null}
          {state.done ? (
            <Badge tone="ok">
              <span role="status">{state.done}</span>
            </Badge>
          ) : null}
          {state.error ? (
            <span className="ap-err" role="alert">
              {state.error}
            </span>
          ) : null}
          <ConfirmButton
            variant="primary"
            loading={pending}
            disabled={ticked.length === 0}
            disabledReason="Tick the chases to send"
            title={`Send ${ticked.length} chase${ticked.length === 1 ? '' : 's'} now?`}
            description="Each one goes to its recipient as written. Open a chase first to read or edit it."
            confirmLabel={`Send ${ticked.length}`}
          >
            {`Approve ${ticked.length} chase${ticked.length === 1 ? '' : 's'}`}
          </ConfirmButton>
        </div>
      </form>
    </section>
  );
}

/**
 * Home's one grouped chase row: every waiting chase sent in one go, through the same bulk action. Not the
 * primary button: "Start reviewing" stays the screen's one dark button.
 */
export function SendAllChases({ ids }: { ids: string[] }) {
  const [state, action, pending] = useActionState(bulkApproveAction, initial);
  return (
    <form action={action} style={{ display: 'contents' }}>
      {ids.map((id) => (
        <input key={id} type="hidden" name="id" value={id} />
      ))}
      {state.done ? (
        <Badge tone="ok">
          <span role="status">{state.done}</span>
        </Badge>
      ) : null}
      {state.error ? (
        <span className="c-crit meta" role="alert">
          {state.error}
        </span>
      ) : null}
      <ConfirmButton
        size="sm"
        className="decision-action"
        loading={pending}
        title={`Send ${ids.length} chases now?`}
        description="Each one goes to its recipient as written. Open Approvals first to read or edit them."
        confirmLabel={`Send ${ids.length}`}
      >
        Send all chases
      </ConfirmButton>
    </form>
  );
}
