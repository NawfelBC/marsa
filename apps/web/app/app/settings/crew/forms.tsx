'use client';

import { Textarea } from '@marsa/ui';
import { FieldRow, SettingsSection } from '../_components/rows';
import { SectionForm } from '../_components/section-form';
import { saveCoordinatorAction } from './actions';

export function CoordinatorForm({
  ignoreSenders,
  freeMailDomains,
  canEdit,
  actingAs,
}: {
  ignoreSenders: string[];
  freeMailDomains: string[];
  canEdit: boolean;
  actingAs: string | null;
}) {
  return (
    <SectionForm
      action={saveCoordinatorAction}
      canEdit={canEdit}
      actingAs={actingAs}
      label="Operations Coordinator settings"
    >
      {({ v, err }) => (
        <SettingsSection title="Operations Coordinator" meta="How it sorts your mailboxes.">
          <FieldRow
            label="Senders it ignores"
            help="One per line: an address, or @domain for a whole company"
            error={err('ignoreSenders')}
            wide
          >
            <Textarea
              name="ignoreSenders"
              rows={4}
              defaultValue={v('ignoreSenders', ignoreSenders.join('\n'))}
              disabled={!canEdit}
            />
          </FieldRow>
          <FieldRow
            label="Free-mail domains"
            help="Addresses here never identify a company on their own (gmail.com, outlook.com…)"
            error={err('freeMailDomains')}
            wide
          >
            <Textarea
              name="freeMailDomains"
              rows={4}
              defaultValue={v('freeMailDomains', freeMailDomains.join('\n'))}
              disabled={!canEdit}
            />
          </FieldRow>
        </SettingsSection>
      )}
    </SectionForm>
  );
}
