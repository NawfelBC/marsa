'use client';

import { Button, Dialog, Label, Textarea } from '@marsa/ui';
import { useActionState, useState } from 'react';
import { approveAction, type DecisionState } from '../../approvals/actions';
import { acceptDifferenceAction, type AcceptState } from './actions';

function OperatorConfirm({ name }: { name: string }) {
  return (
    <label className="m-cluster" style={{ gap: 8, fontSize: 13, marginBottom: 12 }}>
      <input type="checkbox" name="operatorConfirmed" value="true" required />I am deciding as {name}
    </label>
  );
}

/** "Mark B/L as correct" (02 §2.7): resolves the mismatch as accepted, with the reason. */
export function MarkCorrectButton({
  id,
  label,
  docLabel,
  actingAs,
  variant,
}: {
  id: string;
  label: string;
  /** "draft B/L", for the dialog's words. */
  docLabel: string;
  actingAs: string | null;
  variant: 'ghost' | 'secondary';
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState<AcceptState, FormData>(acceptDifferenceAction, {
    error: null,
  });
  // Controlled: React resets a form after its action, and a refused reason must stay typed.
  const [reason, setReason] = useState('');
  return (
    <>
      <Button variant={variant} size={variant === 'ghost' ? 'lg' : 'md'} onClick={() => setOpen(true)}>
        {label}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={`The ${docLabel} is correct`}
        description="The difference is accepted and the correction request is withdrawn. Nothing is sent."
      >
        <form action={action}>
          <input type="hidden" name="id" value={id} />
          {actingAs ? <OperatorConfirm name={actingAs} /> : null}
          <Label label="Why is it right?" help="Kept with the check, e.g. “The B/L weight includes dunnage”">
            <Textarea
              name="reason"
              rows={3}
              maxLength={500}
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Label>
          {state.error ? (
            <p className="m-field-error" role="alert">
              {state.error}
            </p>
          ) : null}
          <div className="m-cluster" style={{ gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={pending}>
              Mark as correct
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

/**
 * "Send correction request" (02 §2.7): approves the drafted `resolve_mismatch` with the same server
 * checks as the approvals screen. What needs more than a click is refused here and opens the approval.
 */
export function SendCorrectionButton({ approvalId, next }: { approvalId: string; next: string }) {
  const [state, approve, pending] = useActionState<DecisionState, FormData>(approveAction, { error: null });
  const problem = state.confirmChecks ?? state.error;
  return (
    <form action={approve} className="m-stack" style={{ gap: 8 }}>
      <input type="hidden" name="id" value={approvalId} />
      <input type="hidden" name="next" value={next} />
      <input type="hidden" name="quick" value="true" />
      {problem ? (
        <>
          <span className="m-field-error" role="alert">
            {problem}
          </span>
          <Button href={`/app/approvals/${approvalId}`} variant="primary" block>
            Open to decide
          </Button>
        </>
      ) : (
        <Button type="submit" variant="primary" block loading={pending}>
          Send correction request
        </Button>
      )}
    </form>
  );
}
