'use client';

import { Button, ConfirmButton, Dialog, Input, Label, Select, Textarea } from '@marsa/ui';
import { Send } from 'lucide-react';
import { useActionState, useState } from 'react';
import { approveAction, type DecisionState } from '../../approvals/actions';
import { acceptDifferenceAction, correctFieldAction, type AcceptState, type CorrectState } from './actions';
import type { Correctable } from './view';

function OperatorConfirm({ name }: { name: string }) {
  return (
    <label className="check" style={{ marginBottom: 12 }}>
      <input type="checkbox" name="operatorConfirmed" value="true" required />I am deciding as {name}
    </label>
  );
}

/** "Mark B/L as correct" (02 §2.7): resolves the mismatch as accepted, with the reason. */
export function MarkCorrectButton({
  id,
  checkIds,
  label,
  docLabel,
  actingAs,
  variant,
}: {
  id: string;
  /** The open mismatches shown, the only ones accepted. */
  checkIds: string[];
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
          {checkIds.map((c) => (
            <input key={c} type="hidden" name="checkId" value={c} />
          ))}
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
            <p className="ap-err" role="alert">
              {state.error}
            </p>
          ) : null}
          <div className="dlg-actions" style={{ marginTop: 12 }}>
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
export function SendCorrectionButton({
  approvalId,
  next,
  className,
}: {
  approvalId: string;
  next: string;
  className?: string;
}) {
  const [state, approve, pending] = useActionState<DecisionState, FormData>(approveAction, { error: null });
  const problem = state.confirmChecks ?? state.error;
  return (
    <form action={approve} className={className ? `stack ${className}` : 'stack'} style={{ gap: 8 }}>
      <input type="hidden" name="id" value={approvalId} />
      <input type="hidden" name="next" value={next} />
      <input type="hidden" name="quick" value="true" />
      {problem ? (
        <>
          <span className="ap-err" role="alert">
            {problem}
          </span>
          <Button href={`/app/approvals/${approvalId}`} variant="primary">
            Open to decide
          </Button>
        </>
      ) : (
        <ConfirmButton
          variant="primary"
          loading={pending}
          title="Send the correction request?"
          description="It goes out as drafted as soon as you confirm. Open the approval first to read or edit it."
          confirmLabel="Send"
        >
          <Send size={15} strokeWidth={1.8} aria-hidden />
          Send correction request
        </ConfirmButton>
      )}
    </form>
  );
}

/**
 * "Correct a value" (02 §3.2 edge case 12): the person types the value the document shows; it becomes the
 * verified value, the crew remembers it, and the documents are checked again.
 */
export function CorrectValueButton({
  id,
  documentId,
  docLabel,
  fields,
  actingAs,
}: {
  id: string;
  documentId: string;
  docLabel: string;
  fields: Correctable[];
  actingAs: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState<CorrectState, FormData>(correctFieldAction, {
    error: null,
  });
  const [path, setPath] = useState(fields[0]?.path ?? '');
  const [value, setValue] = useState('');
  const chosen = fields.find((f) => f.path === path) ?? fields[0];
  if (!chosen) return null;
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        Correct a value
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={`Correct a value on the ${docLabel.toLowerCase()}`}
        description="Type it as the document shows it. The crew remembers the correction and checks the documents again."
      >
        <form action={action} className="stack" style={{ gap: 12 }}>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="documentId" value={documentId} />
          <input type="hidden" name="numeric" value={String(chosen.numeric)} />
          {actingAs ? <OperatorConfirm name={actingAs} /> : null}
          <Label label="Field">
            <Select
              name="path"
              value={chosen.path}
              onChange={(e) => setPath(e.target.value)}
              options={fields.map((f) => ({ value: f.path, label: `${f.label} (read: ${f.current})` }))}
            />
          </Label>
          <Label label="Correct value">
            <Input
              name="value"
              required
              inputMode={chosen.numeric ? 'decimal' : 'text'}
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </Label>
          {state.error ? (
            <p className="ap-err" role="alert">
              {state.error}
            </p>
          ) : null}
          <div className="dlg-actions">
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={pending}>
              Save and check again
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
