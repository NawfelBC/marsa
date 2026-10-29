'use client';

import { Button, Label, Select } from '@marsa/ui';
import { useActionState } from 'react';
import { runEvalAction, type EvalFormState } from './actions';

const initial: EvalFormState = { error: null };

/** "Run suite": a golden set on recordings (free) or live (costs money, needs the key on the worker). */
export function RunSuiteForm({ suites, suite }: { suites: string[]; suite: string | null }) {
  const [state, action, pending] = useActionState(runEvalAction, initial);
  return (
    <form action={action} className="ops-form">
      <Label label="Suite">
        <Select
          name="suite"
          defaultValue={suite ?? suites[0] ?? 'all'}
          options={[{ value: 'all', label: 'All suites' }, ...suites.map((s) => ({ value: s, label: s }))]}
        />
      </Label>
      <fieldset className="ops-inline-field">
        <legend className="meta">Provider</legend>
        <div className="seg">
          {(
            [
              ['fake', 'Recordings'],
              ['gemini', 'Live Gemini'],
            ] as const
          ).map(([value, label]) => (
            <label key={value}>
              <input type="radio" name="provider" value={value} defaultChecked={value === 'fake'} />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      <Button type="submit" variant="primary" loading={pending} block>
        Run suite
      </Button>
      {state.done ? (
        <span className="ok-note" role="status">
          {state.done}
        </span>
      ) : null}
      {state.error ? (
        <span className="err" role="alert">
          {state.error}
        </span>
      ) : null}
      <span className="meta">
        Enqueues <span className="mono">eval.run</span>, the same path as{' '}
        <span className="mono">pnpm eval</span>. Live runs cost real money.
      </span>
    </form>
  );
}
