'use client';

import { Button } from '@marsa/ui/legacy';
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
}: {
  tenantId: string;
  scenarioKey: string;
  label: string;
  step?: 1 | 2;
  runId?: string | null;
  variant?: 'primary' | 'secondary';
  disabled?: boolean;
}) {
  const [state, action, pending] = useActionState<ScenarioState, FormData>(runScenarioAction, {
    error: null,
  });
  return (
    <form action={action} className="m-cluster" style={{ gap: 8 }}>
      <input type="hidden" name="tenantId" value={tenantId} />
      <input type="hidden" name="key" value={scenarioKey} />
      <input type="hidden" name="step" value={step} />
      {runId ? <input type="hidden" name="runId" value={runId} /> : null}
      <Button type="submit" size="sm" variant={variant} loading={pending} disabled={disabled}>
        {label}
      </Button>
      {state.error ? (
        <span className="m-field-error" role="alert">
          {state.error}
        </span>
      ) : null}
    </form>
  );
}
