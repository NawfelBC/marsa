'use client';

import { Button, ConfirmButton, Input, Label, Select, useToast } from '@marsa/ui';
import { useActionState, useEffect, useState } from 'react';
import { addMailboxAction, setMailboxActiveAction, type MailboxFormState } from './actions';

const PURPOSES = [
  { value: 'quotes', label: 'Quotes (quote requests)' },
  { value: 'operations', label: 'Operations (shipments, documents)' },
  { value: 'accounts', label: 'Accounts (supplier invoices)' },
  { value: 'general', label: 'General' },
];

const initial: MailboxFormState = { ok: false, message: null };

function useResultToast(state: MailboxFormState) {
  const { toast } = useToast();
  useEffect(() => {
    if (state.message) toast({ tone: state.ok ? 'ok' : 'crit', title: state.message });
  }, [state, toast]);
}

export function AddMailboxForm() {
  const [formKey, setFormKey] = useState(0);
  const [state, action, pending] = useActionState(async (previous: MailboxFormState, formData: FormData) => {
    const result = await addMailboxAction(previous, formData);
    if (result.ok) setFormKey((k) => k + 1);
    return result;
  }, initial);
  useResultToast(state);
  const errors = state.fieldErrors ?? {};
  return (
    <form key={formKey} action={action} className="set-inset" aria-label="Add a mailbox" noValidate>
      <div className="set-inset-fields">
        <Label label="Mailbox address" error={errors.address}>
          <Input
            name="address"
            type="email"
            autoComplete="off"
            placeholder="quotes@yourcompany.ae"
            required
          />
        </Label>
        <Label label="What it is for" error={errors.purpose} help="Helps the crew sort what arrives">
          <Select name="purpose" options={PURPOSES} defaultValue="operations" />
        </Label>
      </div>
      <div className="set-row-actions">
        <Button type="submit" variant="secondary" loading={pending}>
          Add mailbox
        </Button>
      </div>
    </form>
  );
}

export function MailboxToggle({ id, active, address }: { id: string; active: boolean; address: string }) {
  const [state, action, pending] = useActionState(setMailboxActiveAction, initial);
  useResultToast(state);
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="active" value={active ? 'false' : 'true'} />
      {active ? (
        <ConfirmButton
          size="sm"
          variant="ghost"
          loading={pending}
          aria-label={`Pause ${address}`}
          title={`Pause ${address}?`}
          description="Marsa stops reading new emails here until you resume it. Emails already read stay."
        >
          Pause
        </ConfirmButton>
      ) : (
        <Button type="submit" size="sm" variant="ghost" loading={pending} aria-label={`Resume ${address}`}>
          Resume
        </Button>
      )}
    </form>
  );
}
