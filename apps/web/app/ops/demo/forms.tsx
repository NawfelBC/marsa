'use client';

import { Button, ConfirmButton, StatusDot } from '@marsa/ui';
import { useActionState, useState, type ReactNode } from 'react';
import { clearOutboxAction, resetDemoAction, type DemoState, type ResetState } from './actions';

// The Demo page's own forms (design/screens/OpsDemo): the reset with its anchor, and clearing the outbox.
// The control rows it shares with the Overview are in ./controls.

const ANCHORS = [
  { value: 'today', label: 'Working day, now' },
  { value: 'now', label: 'Now' },
  { value: 'canonical', label: 'Tue 27 Oct, 09:46' },
  { value: 'custom', label: 'Custom' },
] as const;

/** "Reset to canonical state" with the anchor choice (09 §3.1), then seed:verify's answer. */
export function ResetDemo({ last }: { last: ReactNode }) {
  const [state, action, pending] = useActionState<ResetState, FormData>(resetDemoAction, { error: null });
  const [when, setWhen] = useState<string>('today');
  return (
    <form action={action} className="ops-reset">
      <div className="ops-reset-main">
        <div className="ops-two-line">
          <h2 className="h2">Reset to canonical state</h2>
          <span className="meta">
            Re-seeds the demo tenant around the anchor, then runs <span className="mono">seed:verify</span>.
            Under 60 seconds.
          </span>
        </div>
        <fieldset className="ops-inline-field ops-anchor">
          <legend className="meta">Anchor</legend>
          <div className="seg">
            {ANCHORS.map((a) => (
              <label key={a.value}>
                <input
                  type="radio"
                  name="when"
                  value={a.value}
                  checked={when === a.value}
                  onChange={() => setWhen(a.value)}
                />
                {a.label}
              </label>
            ))}
          </div>
          {when === 'custom' ? (
            <span className="ops-btns">
              <label>
                <span className="sr-only">Date</span>
                <input className="inp" type="date" name="date" required />
              </label>
              <label>
                <span className="sr-only">Time</span>
                <input className="inp" type="time" name="time" required />
              </label>
            </span>
          ) : null}
        </fieldset>
      </div>
      <div className="ops-reset-side">
        <ConfirmButton
          variant="primary"
          loading={pending}
          title="Reset the demo tenant?"
          description="Everything in the demo tenant is wiped and seeded again, including approvals, edits and the outbox."
          confirmLabel="Reset"
        >
          Reset demo
        </ConfirmButton>
        {pending ? (
          <span className="meta" role="status">
            Wiping and loading the demo, then checking the canonical values…
          </span>
        ) : state.error ? (
          <span className="err" role="alert">
            {state.error}
          </span>
        ) : state.verify ? (
          <span className="meta" role="status">
            {state.done}{' '}
            {state.verify.ok ? (
              <StatusDot tone="ok">seed:verify passed</StatusDot>
            ) : (
              <StatusDot tone="crit">
                seed:verify found {state.verify.differences.length} differences
              </StatusDot>
            )}
          </span>
        ) : (
          <span className="meta">{last}</span>
        )}
      </div>
      {state.verify && !state.verify.ok ? (
        <ul className="ops-diffs" role="alert">
          {state.verify.differences.map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      ) : state.verify?.ok && state.verify.dateDependent > 0 ? (
        <span className="meta ops-diffs">
          {state.verify.dateDependent} values tied to the date or the time of day (before 09:46) were not
          compared.
        </span>
      ) : null}
    </form>
  );
}

/** "Clear outbox" (09 §3.4): the outbox starts empty from now; nothing is deleted. */
export function ClearOutbox({ tenantId }: { tenantId: string }) {
  const [state, action, pending] = useActionState<DemoState, FormData>(clearOutboxAction, { error: null });
  return (
    <form action={action} className="ops-form inline">
      <input type="hidden" name="tenantId" value={tenantId} />
      {state.error ? (
        <span className="err" role="alert">
          {state.error}
        </span>
      ) : state.done ? (
        <span className="ok-note" role="status">
          {state.done}
        </span>
      ) : null}
      <Button type="submit" variant="ghost" size="sm" loading={pending}>
        Clear outbox
      </Button>
    </form>
  );
}
