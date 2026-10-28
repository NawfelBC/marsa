'use client';

import { Label, Textarea } from '@marsa/ui/legacy';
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
        <div className="st-fields">
          <Label
            label="Senders it ignores"
            help="One per line: an address, or @domain for a whole company"
            error={err('ignoreSenders')}
          >
            <Textarea
              name="ignoreSenders"
              rows={4}
              defaultValue={v('ignoreSenders', ignoreSenders.join('\n'))}
              disabled={!canEdit}
            />
          </Label>
          <Label
            label="Free-mail domains"
            help="Addresses here never identify a company on their own (gmail.com, outlook.com…)"
            error={err('freeMailDomains')}
          >
            <Textarea
              name="freeMailDomains"
              rows={4}
              defaultValue={v('freeMailDomains', freeMailDomains.join('\n'))}
              disabled={!canEdit}
            />
          </Label>
        </div>
      )}
    </SectionForm>
  );
}
