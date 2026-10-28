'use client';

import { Button, Input, Label, Select, Switch } from '@marsa/ui/legacy';
import { useActionState } from 'react';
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
        <>
          <Switch
            name="enabled"
            label="Send the morning brief"
            defaultChecked={on('enabled', values.enabled)}
            disabled={!canEdit}
          />
          <div className="st-fields">
            <Label label="Time" error={err('time')}>
              <Input type="time" name="time" defaultValue={v('time', values.time)} disabled={!canEdit} />
            </Label>
            <Label label="Channel">
              <Select
                name="channel"
                defaultValue={v('channel', values.channel)}
                disabled={!canEdit}
                options={[
                  { value: 'whatsapp', label: 'WhatsApp' },
                  { value: 'email', label: 'Email' },
                ]}
              />
            </Label>
            <Label label="Weekly report day">
              <Select
                name="weeklyReportDay"
                defaultValue={v('weeklyReportDay', values.weeklyReportDay)}
                disabled={!canEdit}
                options={WEEKDAYS.map((d) => ({ value: d, label: DAY[d]! }))}
              />
            </Label>
          </div>
          <fieldset className="st-checks">
            <legend className="m-label">Days</legend>
            {WEEKDAYS.map((d) => (
              <label key={d} className="m-cluster" style={{ gap: 6 }}>
                <input
                  type="checkbox"
                  name={`day.${d}`}
                  defaultChecked={on(`day.${d}`, values.days.includes(d))}
                  disabled={!canEdit}
                />
                {DAY[d]}
              </label>
            ))}
            {err('days') ? <span className="m-field-error">{err('days')}</span> : null}
          </fieldset>
          <fieldset className="st-checks">
            <legend className="m-label">Who gets it (up to five; the owners when nobody is ticked)</legend>
            {team.map((u) => (
              <label key={u.id} className="m-cluster" style={{ gap: 6 }}>
                <input
                  type="checkbox"
                  name={`recipient.${u.id}`}
                  defaultChecked={on(`recipient.${u.id}`, values.recipients.includes(u.id))}
                  disabled={!canEdit}
                />
                {u.name}
                {u.reachable ? null : <span className="m-meta"> · no WhatsApp number yet</span>}
              </label>
            ))}
            {err('recipients') ? <span className="m-field-error">{err('recipients')}</span> : null}
          </fieldset>
          <fieldset className="st-checks">
            <legend className="m-label">Weekly report languages</legend>
            {(['en', 'ar'] as const).map((l) => (
              <label key={l} className="m-cluster" style={{ gap: 6 }}>
                <input
                  type="checkbox"
                  name={`lang.${l}`}
                  defaultChecked={on(`lang.${l}`, values.weeklyReportLanguages.includes(l))}
                  disabled={!canEdit}
                />
                {l === 'en' ? 'English' : 'Arabic'}
              </label>
            ))}
            {err('weeklyReportLanguages') ? (
              <span className="m-field-error">{err('weeklyReportLanguages')}</span>
            ) : null}
          </fieldset>
        </>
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
    <form action={action} className="m-cluster" style={{ gap: 10 }}>
      <Button type="submit" variant="secondary" loading={pending}>
        Send me a test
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
    </form>
  );
}
