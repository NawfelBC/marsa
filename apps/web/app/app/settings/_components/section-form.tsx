'use client';

import { useActionState, type ReactNode } from 'react';
import { useSaveTarget } from './save-bar';
import type { SectionState } from './section-state';

// A settings section's form: values shown again after a refusal, field errors, the operator's "As …"
// confirmation and one Save per section, in the page header (design/screens/Settings). On a phone the
// header's Save sticks to the bottom.

export interface SectionHelpers {
  /** The value to show: what was sent after a refusal, else the saved value. */
  v: (key: string, saved: string | number | boolean) => string;
  /** A switch's state after a refusal, else the saved state. */
  on: (key: string, saved: boolean) => boolean;
  err: (key: string) => string | undefined;
}

export function SectionForm({
  action: serverAction,
  canEdit,
  actingAs,
  label,
  confirm,
  readOnly = 'Only the owner or the section’s manager can change these.',
  children,
}: {
  action: (prev: SectionState, fd: FormData) => Promise<SectionState>;
  canEdit: boolean;
  actingAs: string | null;
  /** The form's accessible name ("Approvals settings"). */
  label: string;
  /** Asks before saving, for sections whose save cannot be taken back (retention deletes data). */
  confirm?: { title: string; description: string };
  /** What a person who cannot edit is told. */
  readOnly?: string;
  children: (h: SectionHelpers) => ReactNode;
}) {
  const [state, action, pending] = useActionState<SectionState, FormData>(serverAction, { error: null });
  const save = useSaveTarget({ state, pending, actingAs, canEdit, confirm });
  const sent = save.sent;
  const helpers: SectionHelpers = {
    v: (key, saved) => sent?.[key] ?? String(saved),
    on: (key, saved) => (sent ? sent[key] === 'on' : saved),
    err: (key) => save.state.fieldErrors?.[key],
  };
  return (
    <form key={save.key} action={action} aria-label={label} className="set-form" {...save.formProps}>
      {canEdit ? null : <p className="meta set-readonly">{readOnly}</p>}
      {/* Fields wait while a save is under way, so nothing typed meanwhile is lost to the form's reset. */}
      <fieldset className="set-fieldset" disabled={pending}>
        {children(helpers)}
      </fieldset>
    </form>
  );
}
