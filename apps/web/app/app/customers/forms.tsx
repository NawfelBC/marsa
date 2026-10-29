'use client';

import { Button, Dialog, Input, Label, Select, StatusDot, Textarea } from '@marsa/ui';
import { useActionState, useState } from 'react';
import { createCustomerAction, updateCustomerAction, type CustomerFormState } from './actions';

interface CustomerFields {
  /** Without an id, the form adds a new customer. */
  id?: string;
  name: string;
  emails: string[];
  phones: string[];
  preferredLanguage: 'en' | 'ar';
  paymentTermsDays: number | null;
}

/**
 * The customer's basic fields. React resets a form after its action, so a refused save re-keys it with
 * what was typed. `onCancel` adds a Cancel beside the submit (the edit dialog).
 */
export function CustomerForm({
  customer,
  actingAs,
  onCancel,
}: {
  customer: CustomerFields;
  actingAs: string | null;
  onCancel?: () => void;
}) {
  const creating = customer.id === undefined;
  const [state, action, pending] = useActionState<CustomerFormState, FormData>(
    creating ? createCustomerAction : updateCustomerAction,
    { error: null },
  );
  const v = state.submitted ?? {
    name: customer.name,
    emails: customer.emails.join(', '),
    phones: customer.phones.join(', '),
    preferredLanguage: customer.preferredLanguage,
    paymentTermsDays: customer.paymentTermsDays === null ? '' : String(customer.paymentTermsDays),
  };
  return (
    <form
      action={action}
      className="stack"
      style={{ gap: 14 }}
      key={JSON.stringify(v)}
      aria-label={creating ? 'New customer' : 'Customer details'}
    >
      {creating ? null : <input type="hidden" name="id" value={customer.id} />}
      <Label label="Name">
        <Input name="name" defaultValue={v.name} required maxLength={200} />
      </Label>
      <Label label="Emails" help="Separate with commas">
        <Textarea name="emails" defaultValue={v.emails} rows={2} />
      </Label>
      <Label label="Phones" help="Separate with commas">
        <Input name="phones" defaultValue={v.phones} />
      </Label>
      <div className="grid2">
        <Label label="Language">
          <Select
            name="preferredLanguage"
            defaultValue={v.preferredLanguage}
            options={[
              { value: 'en', label: 'English' },
              { value: 'ar', label: 'Arabic' },
            ]}
          />
        </Label>
        <Label label="Payment terms (days)">
          <Input name="paymentTermsDays" defaultValue={v.paymentTermsDays} inputMode="numeric" />
        </Label>
      </div>
      {actingAs ? (
        <label className="check">
          <input type="checkbox" name="operatorConfirmed" value="true" required />
          {creating ? 'I am adding this' : 'I am editing this'} as {actingAs}
        </label>
      ) : null}
      {state.error ? (
        <span className="ap-err" role="alert">
          {state.error}
        </span>
      ) : state.done ? (
        <span role="status">
          <StatusDot tone="ok">{state.done}</StatusDot>
        </span>
      ) : null}
      <div className="dlg-actions">
        {onCancel ? (
          <Button variant="ghost" onClick={onCancel}>
            {state.done ? 'Close' : 'Cancel'}
          </Button>
        ) : null}
        <Button type="submit" variant="primary" loading={pending}>
          {creating ? 'Add the customer' : 'Save'}
        </Button>
      </div>
    </form>
  );
}

/** "Edit details" (design/screens/CustomerDetail header): the basic fields in a dialog. */
export function EditCustomerButton({
  customer,
  actingAs,
}: {
  customer: CustomerFields & { id: string };
  actingAs: string | null;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" onClick={() => setOpen(true)}>
        Edit details
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Edit details"
        description="The crew recognises this customer's emails from these addresses, writes in their language, and the Credit Controller uses the payment terms."
      >
        <CustomerForm customer={customer} actingAs={actingAs} onCancel={() => setOpen(false)} />
      </Dialog>
    </>
  );
}
