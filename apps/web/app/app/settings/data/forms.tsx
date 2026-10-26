'use client';

import { InputWithSuffix, Label } from '@marsa/ui';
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
    <SectionForm action={saveRetentionAction} canEdit actingAs={actingAs} label="Data retention">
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
