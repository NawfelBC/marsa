'use client';

import { Button, Label, Select } from '@marsa/ui';
import { useActionState } from 'react';
import { dismissCheckinAction, reviewCheckinAction, type OutcomeState } from '../actions';

const initial: OutcomeState = { error: null };

function OperatorConfirm({ actingAs }: { actingAs: string | null }) {
  return actingAs ? (
    <label className="check">
      <input type="checkbox" name="operatorConfirmed" value="true" required />I am deciding as {actingAs}
    </label>
  ) : null;
}

/** A check-in suggestion's two decisions: put it up for approval, or dismiss it (02 §3.8). */
export function CheckinActions({
  checkinId,
  ready,
  name,
  actingAs,
}: {
  checkinId: string;
  ready: boolean;
  name: string;
  actingAs: string | null;
}) {
  const [review, reviewAction, reviewing] = useActionState(reviewCheckinAction, initial);
  const [dismiss, dismissAction, dismissing] = useActionState(dismissCheckinAction, initial);
  const state = review.error ? review : dismiss;
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="cluster" style={{ gap: 10, alignItems: 'flex-end' }}>
        <form
          action={reviewAction}
          className="cluster"
          style={{ gap: 8 }}
          aria-label={`Check-in for ${name}`}
        >
          <input type="hidden" name="checkinId" value={checkinId} />
          <OperatorConfirm actingAs={actingAs} />
          <Button
            type="submit"
            variant="primary"
            loading={reviewing}
            disabled={!ready}
            disabledReason={
              ready ? undefined : 'Add an email address to one of this customer’s contacts first.'
            }
          >
            Put up for approval
          </Button>
        </form>
        <form
          action={dismissAction}
          className="cluster"
          style={{ gap: 8, alignItems: 'flex-end' }}
          aria-label={`Dismiss the check-in for ${name}`}
        >
          <input type="hidden" name="checkinId" value={checkinId} />
          <Label label="Why dismiss">
            <Select
              name="reason"
              defaultValue="not_now"
              options={[
                { value: 'not_now', label: 'Not now' },
                { value: 'seasonal', label: 'Seasonal (snooze 60 days)' },
              ]}
            />
          </Label>
          <OperatorConfirm actingAs={actingAs} />
          <Button type="submit" variant="ghost" loading={dismissing}>
            Dismiss
          </Button>
        </form>
      </div>
      {state.error ? (
        <span className="ap-err" role="alert">
          {state.error}
        </span>
      ) : state.done ? (
        <p role="status" className="ap-note">
          {state.done}
        </p>
      ) : null}
    </div>
  );
}
