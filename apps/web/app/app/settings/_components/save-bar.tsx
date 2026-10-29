'use client';

import { Badge, Button, ConfirmButton } from '@marsa/ui';
import { createContext, useCallback, useContext, useEffect, useId, useState, type ReactNode } from 'react';
import type { SectionState } from './section-state';

const IDLE: SectionState = { error: null };

// The design puts a section's Discard and Save in the page header (design/screens/Settings), outside the
// form they act on. The form registers itself here; the header's buttons submit it through the `form`
// attribute, and Discard remounts it so switches and selects go back to the saved values too.

export interface SaveTarget {
  formId: string;
  pending: boolean;
  /** Something differs from the saved values (or a refused save left the person's own values). */
  dirty: boolean;
  state: SectionState;
  actingAs: string | null;
  confirm?: { title: string; description: string };
  discard: () => void;
}

// Two contexts: the form only needs the setter (stable), so publishing its state never re-renders it.
const SetTargetContext = createContext<((t: SaveTarget | null) => void) | null>(null);
const TargetContext = createContext<SaveTarget | null>(null);

export function SaveProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<SaveTarget | null>(null);
  return (
    <SetTargetContext.Provider value={setTarget}>
      <TargetContext.Provider value={target}>{children}</TargetContext.Provider>
    </SetTargetContext.Provider>
  );
}

/** Registers the section's form with the header; returns the form's key and props for change tracking. */
export function useSaveTarget(opts: {
  state: SectionState;
  pending: boolean;
  actingAs: string | null;
  canEdit: boolean;
  confirm?: { title: string; description: string };
}) {
  const setTarget = useContext(SetTargetContext);
  const formId = `settings-${useId().replace(/:/g, '')}`;
  const [generation, setGeneration] = useState(0);
  // The save result a change was made after: a newer result (a finished save) means nothing is pending.
  const [changedAfter, setChangedAfter] = useState<SectionState | null>(null);
  // The refused save whose values Discard dropped: the fields go back to the saved values.
  const [dropped, setDropped] = useState<SectionState | null>(null);
  const { pending, actingAs, canEdit, confirm } = opts;
  // After Discard the refused save's message and field errors go too.
  const state = opts.state === dropped ? IDLE : opts.state;
  const sent = state.submitted ?? null;
  const dirty = changedAfter === opts.state || sent !== null;
  const discard = useCallback(() => {
    setChangedAfter(null);
    setDropped(opts.state);
    setGeneration((g) => g + 1);
  }, [opts.state]);
  useEffect(() => {
    if (!setTarget || !canEdit) return;
    setTarget({ formId, pending, dirty, state, actingAs, confirm, discard });
    return () => setTarget(null);
  }, [setTarget, canEdit, formId, pending, dirty, state, actingAs, confirm, discard]);
  const mark = () => setChangedAfter(opts.state);
  return {
    /** The save's result as shown (nothing after Discard). */
    state,
    /** What was sent and refused, unless discarded: the fields show it again. */
    sent,
    // Discard remounts the fields; a refused save remounts them with what was sent.
    key: `${generation}:${sent ? JSON.stringify(sent) : 'saved'}`,
    formProps: {
      id: formId,
      onInput: mark,
      onChange: mark,
      // Switches are buttons: a click on one is a change, unless it is locked.
      onClick: (e: React.MouseEvent<HTMLFormElement>) => {
        const sw = (e.target as HTMLElement).closest('[role="switch"]');
        if (sw && !sw.matches(':disabled, [aria-disabled="true"]')) mark();
      },
    },
  };
}

/** The header's Discard and Save changes, with the save's result and the operator's confirmation. */
export function SaveActions() {
  const target = useContext(TargetContext);
  if (!target) return null;
  const { formId, pending, dirty, state, actingAs, confirm, discard } = target;
  // On a phone the bar is pinned to the bottom only while there is something to save or to read.
  const idle = !dirty && !pending && !state.error && !state.done;
  return (
    <div className={idle ? 'set-save idle' : 'set-save'}>
      {state.error ? (
        <span className="err" role="alert">
          {state.error}
        </span>
      ) : state.done && !dirty ? (
        <span role="status">
          <Badge tone="ok">{state.done}</Badge>
        </span>
      ) : null}
      {actingAs ? (
        <label className="set-as">
          <input type="checkbox" name="operatorConfirmed" value="true" required form={formId} />
          As {actingAs}
        </label>
      ) : null}
      {/* A reason keeps them focusable (aria-disabled), so focus is not lost after a save or a discard. */}
      <Button
        variant="ghost"
        onClick={discard}
        disabled={!dirty || pending}
        disabledReason="Nothing to discard"
      >
        Discard
      </Button>
      {confirm ? (
        <ConfirmButton
          variant="primary"
          loading={pending}
          disabled={!dirty}
          disabledReason="Nothing changed yet"
          form={formId}
          {...confirm}
        >
          Save changes
        </ConfirmButton>
      ) : (
        <Button
          type="submit"
          variant="primary"
          form={formId}
          loading={pending}
          disabled={!dirty}
          disabledReason="Nothing changed yet"
        >
          Save changes
        </Button>
      )}
    </div>
  );
}
