'use client';

import { Button, Input, Label } from '@marsa/ui/legacy';
import { useActionState } from 'react';
import { updateProfileAction, type ProfileState } from './actions';

export function ProfileForm({
  values,
  canEdit,
}: {
  values: { name: string; title: string; salutation: string; whatsappPhone: string };
  canEdit: boolean;
}) {
  const [state, action, pending] = useActionState<ProfileState, FormData>(updateProfileAction, {
    error: null,
  });
  const err = (k: string) => state.fieldErrors?.[k];
  return (
    <form action={action} className="m-stack" style={{ gap: 14 }} aria-label="Your profile">
      <div className="st-fields">
        <Label label="Name" error={err('name')}>
          <Input name="name" defaultValue={values.name} required maxLength={120} disabled={!canEdit} />
        </Label>
        <Label label="Job title" error={err('title')}>
          <Input name="title" defaultValue={values.title} maxLength={80} disabled={!canEdit} />
        </Label>
        <Label label="How the crew addresses you" help="Mr. Khalid, Faisal" error={err('salutation')}>
          <Input name="salutation" defaultValue={values.salutation} maxLength={60} disabled={!canEdit} />
        </Label>
        <Label
          label="WhatsApp number"
          help="For the morning brief and approving on WhatsApp"
          error={err('whatsappPhone')}
        >
          <Input
            name="whatsappPhone"
            type="tel"
            defaultValue={values.whatsappPhone}
            placeholder="+971501234567"
            disabled={!canEdit}
          />
        </Label>
      </div>
      <div className="m-cluster" style={{ gap: 10 }}>
        <Button type="submit" variant="primary" loading={pending} disabled={!canEdit}>
          Save
        </Button>
        {state.error ? (
          <span className="m-field-error" role="alert">
            {state.error}
          </span>
        ) : state.done ? (
          <span className="m-meta" role="status">
            {state.done}
          </span>
        ) : null}
      </div>
    </form>
  );
}
