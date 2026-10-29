'use client';

import { Button } from '@marsa/ui';
import { useActionState } from 'react';
import { runScenarioAction, type ScenarioState } from './scenario-actions';

/** One scenario button (09 §3.3): runs it, or takes its second step once that is ready. */
export function RunScenario({
  tenantId,
  scenarioKey,
  label,
  step = 1,
  runId,
  variant = 'secondary',
  disabled = false,
  disabledReason,
  name,
}: {
  tenantId: string;
  scenarioKey: string;
  label: string;
  step?: 1 | 2;
  runId?: string | null;
  variant?: 'primary' | 'secondary' | 'ghost';
  disabled?: boolean;
  disabledReason?: string;
  /** The scenario's title: every row has a Run button, so each is named by its scenario. */
  name?: string;
}) {
  const [state, action, pending] = useActionState<ScenarioState, FormData>(runScenarioAction, {
    error: null,
  });
  return (
    <form action={action} className="ops-form inline">
      <input type="hidden" name="tenantId" value={tenantId} />
      <input type="hidden" name="key" value={scenarioKey} />
      <input type="hidden" name="step" value={step} />
      {runId ? <input type="hidden" name="runId" value={runId} /> : null}
      {state.error ? (
        <span className="err" role="alert">
          {state.error}
        </span>
      ) : state.done && !pending ? (
        <span className="ok-note" role="status">
          {state.done}
        </span>
      ) : null}
      <Button
        type="submit"
        size="sm"
        variant={variant}
        loading={pending}
        disabled={disabled}
        disabledReason={disabledReason}
        aria-label={name ? `${label}: ${name}` : undefined}
      >
        {label}
      </Button>
    </form>
  );
}
