'use client';

import { Button, Label, Select, StatusDot } from '@marsa/ui';
import { useRouter } from 'next/navigation';
import { useActionState, useEffect } from 'react';
import { addSupplierAction, type AddSupplierState } from '../actions';

const initial: AddSupplierState = { error: null };

/** "Add a supplier" under a batch of rate requests (M15): their email is drafted and joins the batch. */
export function AddSupplier({
  approvalId,
  choices,
  actingAs,
}: {
  approvalId: string;
  choices: Array<{ id: string; name: string }>;
  actingAs: string | null;
}) {
  const [state, action, pending] = useActionState(addSupplierAction, initial);
  const router = useRouter();
  useEffect(() => {
    if (!state.done) return;
    // The Procurement Officer drafts it in seconds: look again so the new email shows without a reload.
    const timers = [3_000, 8_000, 20_000].map((ms) => setTimeout(() => router.refresh(), ms));
    return () => timers.forEach(clearTimeout);
  }, [state, router]);
  if (choices.length === 0) return null;
  return (
    <form action={action} className="cluster" style={{ gap: 8, alignItems: 'flex-end' }}>
      <input type="hidden" name="approvalId" value={approvalId} />
      <Label label="Add a supplier">
        <Select name="partnerId" options={choices.map((c) => ({ value: c.id, label: c.name }))} />
      </Label>
      {actingAs ? (
        <label className="check">
          <input type="checkbox" name="operatorConfirmed" value="true" required />I am deciding as {actingAs}
        </label>
      ) : null}
      <Button type="submit" variant="secondary" loading={pending}>
        Add
      </Button>
      {state.done ? (
        <span role="status">
          <StatusDot tone="ok">{state.done}</StatusDot>
        </span>
      ) : null}
      {state.error ? (
        <span className="ap-err" role="alert">
          {state.error}
        </span>
      ) : null}
    </form>
  );
}
