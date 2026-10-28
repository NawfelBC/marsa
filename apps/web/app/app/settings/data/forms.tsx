'use client';

import { InputWithSuffix, Label } from '@marsa/ui/legacy';
import { SectionForm } from '../_components/section-form';
import { saveRetentionAction } from './actions';

/** Retention, editable by the operator only (clients read it on the page). */
export function RetentionForm({
  aiCallInputsDays,
  rawEmailDays,
  actingAs,
}: {
  aiCallInputsDays: number;
  rawEmailDays: number;
  actingAs: string | null;
}) {
  return (
    <SectionForm
      action={saveRetentionAction}
      canEdit
      actingAs={actingAs}
      label="Data retention"
      confirm={{
        title: 'Save the retention periods?',
        description:
          'At the next nightly clean-up, raw emails and AI inputs older than these periods are deleted for good. A longer period does not bring back what was already deleted.',
      }}
    >
      {({ v, err }) => (
        <div className="st-fields">
          <Label label="Raw emails kept for" error={err('rawEmailDays')}>
            <InputWithSuffix
              name="rawEmailDays"
              suffix="days"
              inputMode="numeric"
              defaultValue={v('rawEmailDays', rawEmailDays)}
            />
          </Label>
          <Label label="AI inputs kept for" error={err('aiCallInputsDays')}>
            <InputWithSuffix
              name="aiCallInputsDays"
              suffix="days"
              inputMode="numeric"
              defaultValue={v('aiCallInputsDays', aiCallInputsDays)}
            />
          </Label>
        </div>
      )}
    </SectionForm>
  );
}
