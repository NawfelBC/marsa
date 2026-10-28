'use client';

import { Button, Chip, ConfirmButton } from '@marsa/ui/legacy';
import { useActionState, type ReactNode } from 'react';
import type { SectionState } from './section-state';

// A settings section's form: values shown again after a refusal, field errors, the operator's "As …"
// confirmation and one Save per section. On a phone the save row sticks to the bottom while editing.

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
  children,
}: {
  action: (prev: SectionState, fd: FormData) => Promise<SectionState>;
  canEdit: boolean;
  actingAs: string | null;
  /** The form's accessible name ("Approvals settings"). */
  label: string;
  /** Asks before saving, for sections whose save cannot be taken back (retention deletes data). */
  confirm?: { title: string; description: string };
  children: (h: SectionHelpers) => ReactNode;
}) {
  const [state, action, pending] = useActionState<SectionState, FormData>(serverAction, { error: null });
  const sent = state.submitted;
  const helpers: SectionHelpers = {
    v: (key, saved) => sent?.[key] ?? String(saved),
    on: (key, saved) => (sent ? sent[key] === 'on' : saved),
    err: (key) => state.fieldErrors?.[key],
  };
  return (
    <form
      key={sent ? JSON.stringify(sent) : 'saved'}
      action={action}
      aria-label={label}
      className="m-stack"
      style={{ gap: 16 }}
    >
      {children(helpers)}
      {canEdit ? (
        <div className="m-cluster st-save" style={{ gap: 10, justifyContent: 'flex-end' }}>
          {actingAs ? (
            <label className="m-cluster" style={{ gap: 6, fontSize: 12.5 }}>
              <input type="checkbox" name="operatorConfirmed" value="true" required />
              As {actingAs}
            </label>
          ) : null}
          {state.error ? (
            <span className="m-field-error" role="alert">
              {state.error}
            </span>
          ) : state.done ? (
            <Chip tone="ok" role="status">
              {state.done}
            </Chip>
          ) : null}
          <Button type="reset" variant="ghost">
            Discard
          </Button>
          {confirm ? (
            <ConfirmButton variant="primary" loading={pending} {...confirm}>
              Save changes
            </ConfirmButton>
          ) : (
            <Button type="submit" variant="primary" loading={pending}>
              Save changes
            </Button>
          )}
        </div>
      ) : (
        <p style={{ fontSize: 13, color: 'var(--muted)' }}>
          Only the owner or the section&apos;s manager can change these.
        </p>
      )}
    </form>
  );
}
