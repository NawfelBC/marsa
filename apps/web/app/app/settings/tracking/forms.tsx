'use client';

import { InputWithSuffix, Switch } from '@marsa/ui';
import { FieldRow, SettingsSection, SwitchRow } from '../_components/rows';
import { SectionForm } from '../_components/section-form';
import { saveTrackingAction } from './actions';

export interface TrackingValues {
  enabled: boolean;
  delayThresholdHours: number;
  freeTimeAlertDays: number[];
  defaultFreeDays: number | null;
  defaultDetentionFreeDays: number | null;
  staleAtSeaHours: number;
  staleNearArrivalHours: number;
}

export function TrackingForm({
  values,
  canEdit,
  actingAs,
}: {
  values: TrackingValues;
  canEdit: boolean;
  actingAs: string | null;
}) {
  return (
    <SectionForm action={saveTrackingAction} canEdit={canEdit} actingAs={actingAs} label="Tracking">
      {({ v, on, err }) => (
        <>
          <SettingsSection
            title="Milestones"
            meta="Read from the carrier and airline emails, arrival notices and delivery orders you already receive."
          >
            <SwitchRow
              label="Track shipments from email"
              help="The Operations Coordinator saves departures, arrivals and gate events on each shipment, with the email they came from"
            >
              <Switch
                name="enabled"
                label="Track shipments from email"
                defaultChecked={on('enabled', values.enabled)}
                disabled={!canEdit}
              />
            </SwitchRow>
            <FieldRow
              label="Warn the customer when the ETA moves by more than"
              help="The Shipment Controller drafts a short heads-up for your approval"
              error={err('delayThresholdHours')}
            >
              <InputWithSuffix
                name="delayThresholdHours"
                suffix="hours"
                inputMode="numeric"
                defaultValue={v('delayThresholdHours', values.delayThresholdHours)}
                disabled={!canEdit}
              />
            </FieldRow>
            <FieldRow
              label="Say the data is old after, at sea"
              help="A “where is my shipment” reply says the update is old instead of sounding sure"
              error={err('staleAtSeaHours')}
            >
              <InputWithSuffix
                name="staleAtSeaHours"
                suffix="hours"
                inputMode="numeric"
                defaultValue={v('staleAtSeaHours', values.staleAtSeaHours)}
                disabled={!canEdit}
              />
            </FieldRow>
            <FieldRow label="… and within two days of arrival" error={err('staleNearArrivalHours')}>
              <InputWithSuffix
                name="staleNearArrivalHours"
                suffix="hours"
                inputMode="numeric"
                defaultValue={v('staleNearArrivalHours', values.staleNearArrivalHours)}
                disabled={!canEdit}
              />
            </FieldRow>
          </SettingsSection>
          <SettingsSection
            title="Free time"
            meta="Free days come from the arrival notice first, then your agreements, then the defaults below. Marsa never assumes them."
          >
            <FieldRow
              label="Alert at"
              help="Days of free time left: a notification for the person on the shipment and a note for the customer"
              error={err('freeTimeAlertDays')}
            >
              <InputWithSuffix
                name="freeTimeAlertDays"
                suffix="days left"
                defaultValue={v('freeTimeAlertDays', values.freeTimeAlertDays.join(', '))}
                disabled={!canEdit}
              />
            </FieldRow>
            <FieldRow
              label="Default free days (demurrage)"
              help="Leave empty when you have none: a shipment without an arrival notice then says “free time unknown”"
              error={err('defaultFreeDays')}
            >
              <InputWithSuffix
                name="defaultFreeDays"
                suffix="days"
                inputMode="numeric"
                placeholder="Unknown"
                defaultValue={v('defaultFreeDays', values.defaultFreeDays ?? '')}
                disabled={!canEdit}
              />
            </FieldRow>
            <FieldRow label="Default free days (detention)" error={err('defaultDetentionFreeDays')}>
              <InputWithSuffix
                name="defaultDetentionFreeDays"
                suffix="days"
                inputMode="numeric"
                placeholder="Unknown"
                defaultValue={v('defaultDetentionFreeDays', values.defaultDetentionFreeDays ?? '')}
                disabled={!canEdit}
              />
            </FieldRow>
          </SettingsSection>
        </>
      )}
    </SectionForm>
  );
}
