'use client';

import { Button, Chip, Input, Label, Select, Textarea } from '@marsa/ui/legacy';
import { useActionState } from 'react';
import { createCustomerAction, updateCustomerAction, type CustomerFormState } from './actions';

/** The customer’s basic fields; React resets a form after its action, so a refused save re-keys it with what was typed. */
export function CustomerForm({
  customer,
  actingAs,
}: {
  /** Without an id, the form adds a new customer. */
  customer: {
    id?: string;
    name: string;
    emails: string[];
    phones: string[];
    preferredLanguage: 'en' | 'ar';
    paymentTermsDays: number | null;
  };
  actingAs: string | null;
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
    <form action={action} className="m-stack" style={{ gap: 12 }} key={JSON.stringify(v)}>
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
      <div className="st-fields">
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
      <div className="m-cluster" style={{ gap: 10, justifyContent: 'flex-end' }}>
        {actingAs ? (
          <label className="m-cluster" style={{ gap: 6, fontSize: 12.5 }}>
            <input type="checkbox" name="operatorConfirmed" value="true" required />
            As {actingAs}
          </label>
        ) : null}
        {state.error ? (
          <span className="m-field-error" role="alert">
            {state.error}
          </span>
        ) : state.done ? (
          <Chip tone="ok" role="status">
            {state.done}
          </Chip>
        ) : null}
        <Button type="submit" variant={creating ? 'primary' : 'secondary'} loading={pending}>
          {creating ? 'Add the customer' : 'Save'}
        </Button>
      </div>
    </form>
  );
}
