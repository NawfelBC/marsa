'use client';

import { Button, ConfirmButton } from '@marsa/ui/legacy';
import { useActionState } from 'react';
import { approveAction, type DecisionState } from '../actions';

/**
 * "Approve & send" straight from a list (02 §2.4): the same server checks as the detail screen. What
 * needs more than one click (failed checks to confirm, a draft-only crew member's text to copy) is
 * refused here and sends the user to the detail screen.
 */
export function QuickApprove({ id, label, next }: { id: string; label: string; next: string }) {
  const [state, approve, pending] = useActionState<DecisionState, FormData>(approveAction, { error: null });
  const problem = state.confirmChecks ?? state.error;
  return (
    <form action={approve} style={{ display: 'contents' }}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="next" value={next} />
      <input type="hidden" name="quick" value="true" />
      {problem ? (
        <>
          <span className="m-field-error" role="alert">
            {problem}
          </span>
          <Button href={`/app/approvals/${id}`} variant="primary">
            Open to decide
          </Button>
        </>
      ) : (
        <ConfirmButton
          variant="primary"
          loading={pending}
          title={`${label}?`}
          description="It goes out as drafted as soon as you confirm. Open it first to read or edit it."
        >
          {label}
        </ConfirmButton>
      )}
    </form>
  );
}
