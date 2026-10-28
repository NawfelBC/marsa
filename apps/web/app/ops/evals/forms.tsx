'use client';

import { Button, Chip, Label, Select } from '@marsa/ui/legacy';
import { useActionState } from 'react';
import { runEvalAction, type EvalFormState } from './actions';

const initial: EvalFormState = { error: null };

/** "Run suite": a golden set on recordings (free) or live (costs money, needs the key on the worker). */
export function RunSuiteForm({ suites }: { suites: string[] }) {
  const [state, action, pending] = useActionState(runEvalAction, initial);
  return (
    <form action={action} className="m-cluster" style={{ gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
      <Label label="Suite">
        <Select
          name="suite"
          defaultValue={suites[0] ?? 'all'}
          options={[{ value: 'all', label: 'All suites' }, ...suites.map((s) => ({ value: s, label: s }))]}
        />
      </Label>
      <Label label="Provider">
        <Select
          name="provider"
          defaultValue="fake"
          options={[
            { value: 'fake', label: 'Recordings (free)' },
            { value: 'gemini', label: 'Live Gemini (costs money)' },
          ]}
        />
      </Label>
      <Button type="submit" variant="primary" loading={pending}>
        Run suite
      </Button>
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
    </form>
  );
}
