'use client';

import { Badge, ConfirmButton as KitConfirmButton } from '@marsa/ui';
import { Card, Chip, ConfirmButton } from '@marsa/ui/legacy';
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
    <Card as="section" aria-label="Chases to send">
      <form action={action} className="m-stack" style={{ gap: 10 }}>
        <fieldset className="m-stack" style={{ gap: 8, border: 0, padding: 0, margin: 0 }}>
          <legend className="m-h3" style={{ marginBottom: 6 }}>
            {chases.length} chases ready to send
          </legend>
          {chases.map((c) => (
            <label key={c.id} className="m-cluster" style={{ gap: 8, alignItems: 'flex-start' }}>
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
                {c.summary ? <span className="m-desc"> · {c.summary}</span> : null}
              </span>
            </label>
          ))}
        </fieldset>
        <div className="m-cluster" style={{ gap: 10, justifyContent: 'flex-end' }}>
          {actingAs ? (
            <label className="m-cluster" style={{ gap: 8, fontSize: 13 }}>
              <input type="checkbox" name="operatorConfirmed" value="true" required />I am deciding as{' '}
              {actingAs}
            </label>
          ) : null}
          {state.done ? (
            <Chip tone="ok" role="status">
              {state.done}
            </Chip>
          ) : null}
          {state.error ? (
            <span className="m-field-error" role="alert">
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
    </Card>
  );
}

/**
 * Mission Control's one grouped chase row: every waiting chase sent in one go, through the same bulk
 * action. Not the primary button: "Review N approvals" stays the screen's one orange button.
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
      <KitConfirmButton
        size="sm"
        className="decision-action"
        loading={pending}
        title={`Send ${ids.length} chases now?`}
        description="Each one goes to its recipient as written. Open Approvals first to read or edit them."
        confirmLabel={`Send ${ids.length}`}
      >
        Send all chases
      </KitConfirmButton>
    </form>
  );
}
