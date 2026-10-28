'use client';

import { Button, Label, Textarea } from '@marsa/ui/legacy';
import { useActionState } from 'react';
import { addNoteAction, type NoteState } from './actions';

const initial: NoteState = { error: null };

/** A note on the timeline; "@Name" tells a colleague (02 §2.13). */
export function NoteForm({ shipmentRef }: { shipmentRef: string }) {
  const [state, action, pending] = useActionState(addNoteAction, initial);
  return (
    <form key={state.saved ?? 0} action={action} className="m-stack" style={{ gap: 8 }}>
      <input type="hidden" name="ref" value={shipmentRef} />
      <Label label="Add a note" help="Type @ and a name to tell a colleague" error={state.error ?? undefined}>
        <Textarea name="body" rows={3} maxLength={2000} required placeholder="@Reema the shipper called…" />
      </Label>
      <div className="m-cluster" style={{ gap: 8, justifyContent: 'flex-end' }}>
        {state.saved ? (
          <span className="m-meta" role="status">
            Note added
          </span>
        ) : null}
        <Button type="submit" variant="secondary" size="sm" loading={pending}>
          Add note
        </Button>
      </div>
    </form>
  );
}
