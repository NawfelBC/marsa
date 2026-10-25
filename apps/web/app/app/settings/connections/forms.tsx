'use client';

import { Button, Grid, Input, Label, Select, useToast } from '@marsa/ui';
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
    <form key={formKey} action={action} className="m-stack" style={{ gap: 14 }} noValidate>
      <Grid min={220} gap={14}>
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
      </Grid>
      <div>
        <Button type="submit" variant="primary" loading={pending}>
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
      <Button
        type="submit"
        size="sm"
        variant="ghost"
        loading={pending}
        aria-label={`${active ? 'Pause' : 'Resume'} ${address}`}
      >
        {active ? 'Pause' : 'Resume'}
      </Button>
    </form>
  );
}
