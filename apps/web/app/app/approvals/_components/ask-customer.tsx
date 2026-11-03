'use client';

import { Button, Dialog, Label, Textarea } from '@marsa/ui';
import { useActionState, useState } from 'react';
import { askCustomerAction, type AskState } from '../actions';

/** "Ask customer" (02 §2.5.2): a question to the customer, drafted by the Pricing Officer for approval. */
export function AskCustomer({ approvalId, label = 'Ask customer' }: { approvalId: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState<AskState, FormData>(askCustomerAction, { error: null });
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        {label}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Ask the customer"
        description="The Pricing Officer writes the question in the customer's language; you approve it before it goes. The quote keeps waiting."
      >
        <form action={action} className="stack" style={{ gap: 12 }}>
          <input type="hidden" name="id" value={approvalId} />
          <Label label="What should we ask?">
            <Textarea
              name="question"
              rows={3}
              maxLength={300}
              required
              placeholder="Can the pallets be stacked?"
            />
          </Label>
          {state.error ? (
            <span className="ap-err" role="alert">
              {state.error}
            </span>
          ) : null}
          <div className="dlg-actions">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={pending}>
              Draft the question
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
