'use client';

import { Button, Checkbox, Input, Select, Switch } from '@marsa/ui';
import { useActionState } from 'react';
import { FieldRow, SettingsSection, SwitchRow } from '../_components/rows';
import { SectionForm } from '../_components/section-form';
import type { SectionState } from '../_components/section-state';
import { saveBriefAction, sendTestBriefAction } from './actions';
import { WEEKDAYS } from './_lib/weekdays';

export interface BriefValues {
  enabled: boolean;
  time: string;
  days: string[];
  channel: 'whatsapp' | 'email';
  recipients: string[];
  weeklyReportLanguages: string[];
  weeklyReportDay: string;
}

const DAY: Record<string, string> = {
  mon: 'Mon',
  tue: 'Tue',
  wed: 'Wed',
  thu: 'Thu',
  fri: 'Fri',
  sat: 'Sat',
  sun: 'Sun',
};

/** A row of checkboxes with its explanation on the left (the Settings design's field row). */
function Checks({
  legend,
  help,
  error,
  children,
}: {
  legend: string;
  help?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <fieldset className="fr wide set-limit">
      <legend className="sr-only">
        {legend}
        {help ? `. ${help}` : ''}
      </legend>
      <div className="fr-text" aria-hidden="true">
        <b>{legend}</b>
        {help ? <span>{help}</span> : null}
      </div>
      <div className="fr-control">
        <div className="set-checks">{children}</div>
        {error ? (
          <span className="err" role="alert">
            {error}
          </span>
        ) : null}
      </div>
    </fieldset>
  );
}

export function BriefForm({
  values,
  team,
  canEdit,
  actingAs,
}: {
  values: BriefValues;
  team: Array<{ id: string; name: string; reachable: boolean }>;
  canEdit: boolean;
  actingAs: string | null;
}) {
  return (
    <SectionForm action={saveBriefAction} canEdit={canEdit} actingAs={actingAs} label="Owner’s brief">
      {({ v, on, err }) => (
        <SettingsSection
          title="When and to whom"
          meta="Yesterday’s business and the decisions waiting, every morning. The Chief of Staff writes it; the numbers come from your data."
        >
          <SwitchRow label="Send the morning brief" help="Off: nobody gets it until it is switched on again">
            <Switch
              name="enabled"
              label="Send the morning brief"
              defaultChecked={on('enabled', values.enabled)}
              disabled={!canEdit}
            />
          </SwitchRow>
          <FieldRow label="Time" help="In your company’s time zone" error={err('time')}>
            <Input type="time" name="time" defaultValue={v('time', values.time)} disabled={!canEdit} />
          </FieldRow>
          <FieldRow label="Channel" help="Where the brief arrives">
            <Select
              name="channel"
              defaultValue={v('channel', values.channel)}
              disabled={!canEdit}
              options={[
                { value: 'whatsapp', label: 'WhatsApp' },
                { value: 'email', label: 'Email' },
              ]}
            />
          </FieldRow>
          <Checks legend="Days" error={err('days')}>
            {WEEKDAYS.map((d) => (
              <Checkbox
                key={d}
                label={DAY[d]}
                name={`day.${d}`}
                defaultChecked={on(`day.${d}`, values.days.includes(d))}
                disabled={!canEdit}
              />
            ))}
          </Checks>
          <Checks
            legend="Who gets it"
            help="Up to five; the owners when nobody is ticked"
            error={err('recipients')}
          >
            {team.map((u) => (
              <Checkbox
                key={u.id}
                label={
                  <>
                    {u.name}
                    {u.reachable ? null : <span className="meta"> · no WhatsApp number yet</span>}
                  </>
                }
                name={`recipient.${u.id}`}
                defaultChecked={on(`recipient.${u.id}`, values.recipients.includes(u.id))}
                disabled={!canEdit}
              />
            ))}
          </Checks>
          <FieldRow label="Weekly report day" help="The Chief of Staff writes the week’s report that morning">
            <Select
              name="weeklyReportDay"
              defaultValue={v('weeklyReportDay', values.weeklyReportDay)}
              disabled={!canEdit}
              options={WEEKDAYS.map((d) => ({ value: d, label: DAY[d]! }))}
            />
          </FieldRow>
          <Checks legend="Weekly report languages" error={err('weeklyReportLanguages')}>
            {(['en', 'ar'] as const).map((l) => (
              <Checkbox
                key={l}
                label={l === 'en' ? 'English' : 'Arabic'}
                name={`lang.${l}`}
                defaultChecked={on(`lang.${l}`, values.weeklyReportLanguages.includes(l))}
                disabled={!canEdit}
              />
            ))}
          </Checks>
        </SettingsSection>
      )}
    </SectionForm>
  );
}

/** "Send me a test" (02 §2.11): today's brief now, to the person asking. */
export function SendTestBrief() {
  const [state, action, pending] = useActionState<SectionState, FormData>(sendTestBriefAction, {
    error: null,
  });
  return (
    <form action={action} className="set-row-actions set-test">
      {state.error ? (
        <span className="err" role="alert">
          {state.error}
        </span>
      ) : state.done ? (
        <span className="meta" role="status">
          {state.done}
        </span>
      ) : null}
      <Button type="submit" variant="secondary" size="sm" loading={pending}>
        Send me a test
      </Button>
    </form>
  );
}
