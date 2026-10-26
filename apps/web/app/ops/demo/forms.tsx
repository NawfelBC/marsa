'use client';

import { Button, Chip, Input, Label } from '@marsa/ui';
import { useActionState, useState } from 'react';
import {
  backToGrowthAction,
  resetDemoAction,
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
          <label key={value} className="m-cluster" style={{ gap: 8, fontSize: 14 }}>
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
        <Button type="submit" variant="primary" loading={pending}>
          Reset to canonical state
        </Button>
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
          <Chip tone="ok" dot>
            seed:verify passed
          </Chip>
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
