'use client';

import { Input } from '@marsa/ui';
import { FieldRow, SettingsSection } from '../_components/rows';
import { SectionForm } from '../_components/section-form';
import { updateProfileAction } from './actions';

export function ProfileForm({
  values,
  canEdit,
}: {
  values: { name: string; title: string; salutation: string; whatsappPhone: string };
  canEdit: boolean;
}) {
  return (
    <SectionForm
      action={updateProfileAction}
      canEdit={canEdit}
      actingAs={null}
      label="Your profile"
      readOnly="Only the person themselves changes their profile."
    >
      {({ v, err }) => (
        <SettingsSection
          title="Your details"
          meta="How you appear to your team and how the crew reaches you."
        >
          <FieldRow label="Name" error={err('name')}>
            <Input
              name="name"
              defaultValue={v('name', values.name)}
              required
              maxLength={120}
              disabled={!canEdit}
            />
          </FieldRow>
          <FieldRow label="Job title" error={err('title')}>
            <Input name="title" defaultValue={v('title', values.title)} maxLength={80} disabled={!canEdit} />
          </FieldRow>
          <FieldRow label="How the crew addresses you" help="Mr. Khalid, Faisal" error={err('salutation')}>
            <Input
              name="salutation"
              defaultValue={v('salutation', values.salutation)}
              maxLength={60}
              disabled={!canEdit}
            />
          </FieldRow>
          <FieldRow
            label="WhatsApp number"
            help="For the morning brief and approving on WhatsApp"
            error={err('whatsappPhone')}
          >
            <Input
              name="whatsappPhone"
              type="tel"
              defaultValue={v('whatsappPhone', values.whatsappPhone)}
              placeholder="+971501234567"
              disabled={!canEdit}
            />
          </FieldRow>
        </SettingsSection>
      )}
    </SectionForm>
  );
}
