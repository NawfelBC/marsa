'use client';

import { Button, Chip, ConfirmButton, Input, Label, Select } from '@marsa/ui/legacy';
import { useActionState, useState } from 'react';
import {
  backToGrowthAction,
  advanceTimeAction,
  clearOutboxAction,
  resetDemoAction,
  setAiModeAction,
  setCrewPausedAction,
  shiftDemoAction,
  showFullPackageAction,
  type DemoState,
  type ResetState,
} from './actions';

const initial: DemoState = { error: null };

/** "Show Full package" / "Back to Growth" (09 §3.6). */
export function PackageSwitch({ tenantId, full }: { tenantId: string; full: boolean }) {
  const [state, action, pending] = useActionState(full ? backToGrowthAction : showFullPackageAction, initial);
  return (
    <form action={action} className="m-cluster" style={{ gap: 10 }}>
      <input type="hidden" name="tenantId" value={tenantId} />
      <Button type="submit" variant={full ? 'secondary' : 'primary'} loading={pending}>
        {full ? 'Back to Growth' : 'Show Full package'}
      </Button>
      {state.error ? (
        <span className="m-field-error" role="alert">
          {state.error}
        </span>
      ) : state.done ? (
        <span className="m-meta" role="status">
          {state.done}
        </span>
      ) : pending && !full ? (
        <span className="m-meta" role="status">
          Hiring the Full crew and pricing the tender…
        </span>
      ) : null}
    </form>
  );
}

/** "Reset to canonical state" with the anchor choice (09 §3.1). */
export function ResetDemo() {
  const [state, action, pending] = useActionState<ResetState, FormData>(resetDemoAction, { error: null });
  const [when, setWhen] = useState('today');
  return (
    <form action={action} className="m-stack" style={{ gap: 12 }}>
      <fieldset className="m-stack" style={{ gap: 8, border: 0, padding: 0, margin: 0 }}>
        <legend className="m-label" style={{ marginBottom: 6 }}>
          &ldquo;Today&rdquo; is
        </legend>
        {(
          [
            ['today', 'Now, on a working day (default)'],
            ['now', 'Now, whatever the day'],
            ['canonical', 'Tuesday 27 October 2026, 09:46 (the mockups)'],
            ['custom', 'A date and time of my choice'],
          ] as const
        ).map(([value, label]) => (
          // The radio stays beside its label when the label wraps (phone).
          <label
            key={value}
            className="m-cluster"
            style={{ gap: 8, fontSize: 14, flexWrap: 'nowrap', alignItems: 'baseline' }}
          >
            <input
              type="radio"
              name="when"
              value={value}
              checked={when === value}
              onChange={() => setWhen(value)}
            />
            {label}
          </label>
        ))}
      </fieldset>
      {when === 'custom' ? (
        <div className="st-fields">
          <Label label="Date">
            <Input type="date" name="date" required />
          </Label>
          <Label label="Time">
            <Input type="time" name="time" required />
          </Label>
        </div>
      ) : null}
      <div className="m-cluster" style={{ gap: 10 }}>
        <ConfirmButton
          variant="primary"
          loading={pending}
          title="Reset the demo tenant?"
          description="Everything in the demo tenant is wiped and seeded again, including approvals, edits and the outbox."
          confirmLabel="Reset"
        >
          Reset to canonical state
        </ConfirmButton>
        {pending ? (
          <span className="m-meta" role="status">
            Wiping and loading the demo, then checking the canonical values…
          </span>
        ) : state.error ? (
          <span className="m-field-error" role="alert">
            {state.error}
          </span>
        ) : state.done ? (
          <span className="m-meta" role="status">
            {state.done}
          </span>
        ) : null}
      </div>
      {state.verify ? (
        state.verify.ok ? (
          <span className="m-cluster" style={{ gap: 8 }}>
            <Chip tone="ok" dot>
              seed:verify passed
            </Chip>
            {state.verify.dateDependent > 0 ? (
              <span className="m-meta">
                {state.verify.dateDependent} values tied to the date or the time of day (before 09:46) were
                not compared.
              </span>
            ) : null}
          </span>
        ) : (
          <div className="m-stack" style={{ gap: 6 }} role="alert">
            <Chip tone="crit" dot>
              seed:verify found {state.verify.differences.length} differences
            </Chip>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
              {state.verify.differences.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          </div>
        )
      ) : null}
    </form>
  );
}

/** "Make it today" (09 §3.2). */
export function MakeItToday({ tenantId }: { tenantId: string }) {
  const [state, action, pending] = useActionState(shiftDemoAction, initial);
  return (
    <form action={action} className="m-cluster" style={{ gap: 10 }}>
      <input type="hidden" name="tenantId" value={tenantId} />
      <Button type="submit" variant="secondary" loading={pending}>
        Make it today
      </Button>
      {state.error ? (
        <span className="m-field-error" role="alert">
          {state.error}
        </span>
      ) : state.done ? (
        <span className="m-meta" role="status">
          {state.done}
        </span>
      ) : null}
    </form>
  );
}

/** Live or offline AI (09 §3.5): one button to switch to the other mode. */
export function AiModeSwitch({ tenantId, offline }: { tenantId: string; offline: boolean }) {
  const [state, action, pending] = useActionState(setAiModeAction, initial);
  return (
    <form action={action} className="m-cluster" style={{ gap: 10 }}>
      <input type="hidden" name="tenantId" value={tenantId} />
      <input type="hidden" name="mode" value={offline ? 'live' : 'offline'} />
      <Button type="submit" variant="secondary" loading={pending}>
        {offline ? 'Switch to live AI' : 'Switch to offline'}
      </Button>
      {state.error ? (
        <span className="m-field-error" role="alert">
          {state.error}
        </span>
      ) : state.done ? (
        <span className="m-meta" role="status">
          {state.done}
        </span>
      ) : null}
    </form>
  );
}

function Outcome({ state, pending, busy }: { state: DemoState; pending: boolean; busy?: string }) {
  return state.error ? (
    <span className="m-field-error" role="alert">
      {state.error}
    </span>
  ) : state.done ? (
    <span className="m-meta" role="status">
      {state.done}
    </span>
  ) : pending && busy ? (
    <span className="m-meta" role="status">
      {busy}
    </span>
  ) : null;
}

/** "Pause crew" / "Resume crew" (09 §3.4). */
export function PauseCrew({ tenantId, paused }: { tenantId: string; paused: boolean }) {
  const [state, action, pending] = useActionState(setCrewPausedAction, initial);
  return (
    <form action={action} className="m-cluster" style={{ gap: 10 }}>
      <input type="hidden" name="tenantId" value={tenantId} />
      <input type="hidden" name="paused" value={paused ? 'false' : 'true'} />
      <Button type="submit" variant={paused ? 'primary' : 'secondary'} loading={pending}>
        {paused ? 'Resume crew' : 'Pause crew'}
      </Button>
      <Outcome state={state} pending={pending} />
    </form>
  );
}

/** "Advance time" (09 §3.4): the clock jumps and the scheduled scans run on it. */
export function AdvanceTime({ tenantId }: { tenantId: string }) {
  const [state, action, pending] = useActionState(advanceTimeAction, initial);
  return (
    <form action={action} className="m-cluster" style={{ gap: 10 }}>
      <input type="hidden" name="tenantId" value={tenantId} />
      <Label label="Advance by">
        <Select
          name="hours"
          defaultValue="48"
          options={[
            { value: '6', label: '6 hours' },
            { value: '24', label: '1 day' },
            { value: '48', label: '2 days' },
            { value: '72', label: '3 days' },
            { value: '168', label: '1 week' },
          ]}
        />
      </Label>
      <ConfirmButton
        variant="secondary"
        loading={pending}
        title="Advance the demo clock?"
        description="The clock jumps forward and the follow-up, document and overdue scans run on the new time. Only a reset takes it back."
      >
        Advance time
      </ConfirmButton>
      <Outcome state={state} pending={pending} />
    </form>
  );
}

/** "Clear demo outbox" (09 §3.4). */
export function ClearOutbox({ tenantId }: { tenantId: string }) {
  const [state, action, pending] = useActionState(clearOutboxAction, initial);
  return (
    <form action={action} className="m-cluster" style={{ gap: 10 }}>
      <input type="hidden" name="tenantId" value={tenantId} />
      <Button type="submit" variant="secondary" loading={pending}>
        Clear demo outbox
      </Button>
      <Outcome state={state} pending={pending} />
    </form>
  );
}
