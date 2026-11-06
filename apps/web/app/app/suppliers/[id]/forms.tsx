'use client';

import { Badge, Button, Checkbox, ConfirmButton, Input, Label, Select, Textarea } from '@marsa/ui';
import { useActionState } from 'react';
import {
  decideSuggestionAction,
  saveContactAction,
  setContactActiveAction,
  setContactsPerLegAction,
  setDefaultContactAction,
  type ContactFormValues,
  type ContactState,
  type PerLegState,
} from './actions';

// The supplier page's forms (B271): a contact with its tags, the row actions, how many contacts are asked
// per leg, and a suggestion's confirm or dismiss. Built from the kit, like Settings › Partners.

export interface Option {
  value: string;
  label: string;
}

function ActingAs({ actingAs }: { actingAs: string | null }) {
  return actingAs ? (
    <label className="set-as">
      <input type="checkbox" name="operatorConfirmed" value="true" required />
      As {actingAs}
    </label>
  ) : null;
}

function Checks(props: {
  id: string;
  label: string;
  hint: string;
  name: string;
  options: Option[];
  checked: string[];
}) {
  return (
    <div className="flbl" role="group" aria-labelledby={props.id} aria-describedby={`${props.id}-hint`}>
      <span id={props.id}>{props.label}</span>
      <div className="set-checks">
        {props.options.map((o) => (
          <Checkbox
            key={o.value}
            name={props.name}
            value={o.value}
            label={o.label}
            defaultChecked={props.checked.includes(o.value)}
          />
        ))}
      </div>
      <span className="hint" id={`${props.id}-hint`}>
        {props.hint}
      </span>
    </div>
  );
}

/** Add a contact, or change one (its details, tags and priority). */
export function ContactForm(props: {
  supplierId: string;
  contactId: string | null;
  values: ContactFormValues;
  /** Editing tags suggested from past emails: saving confirms them as edited. */
  confirmingSuggestion?: boolean;
  options: { modes: Option[]; legs: Option[]; cargo: Option[] };
  actingAs: string | null;
  closeHref: string;
}) {
  const [state, action, pending] = useActionState<ContactState, FormData>(saveContactAction, { error: null });
  const err = (k: string) => state.fieldErrors?.[k];
  const v = state.submitted ?? props.values;
  const formId = props.contactId ? `contact-${props.contactId}` : 'contact-new';
  return (
    <form
      key={JSON.stringify(state.submitted ?? {})}
      action={action}
      className="set-inset"
      aria-label={props.contactId ? `Change ${props.values.name}` : 'Add a contact'}
    >
      <input type="hidden" name="supplierId" value={props.supplierId} />
      {props.contactId ? <input type="hidden" name="contactId" value={props.contactId} /> : null}
      {props.confirmingSuggestion ? <input type="hidden" name="confirmSuggestion" value="true" /> : null}
      <div className="set-inset-fields">
        <Label label="Name" error={err('name')}>
          <Input name="name" defaultValue={v.name} placeholder="Rashid Al Marri" maxLength={200} required />
        </Label>
        <Label label="Email" error={err('email')}>
          <Input
            name="email"
            type="email"
            defaultValue={v.email}
            placeholder="rashid@line.com"
            inputMode="email"
            maxLength={320}
            required
          />
        </Label>
        <Label label="Phone" error={err('phone')} help="Optional">
          <Input name="phone" defaultValue={v.phone} placeholder="+971 50 123 4567" maxLength={40} />
        </Label>
        <Label label="Job title" error={err('roleTitle')} help="Optional: Export desk, Pricing manager…">
          <Input name="roleTitle" defaultValue={v.roleTitle} maxLength={200} />
        </Label>
        <Label
          label="Priority"
          error={err('priority')}
          help="1 is asked first among contacts covering the same lane"
        >
          <Input name="priority" type="number" min={1} max={99} defaultValue={v.priority} required />
        </Label>
        <Label
          label="Lanes"
          error={err('lanes')}
          help="Empty: any lane. Ports, airports, cities, countries or regions: from AEJEA, to KSA, DXB, city Dubai, GCC"
        >
          <Input name="lanes" defaultValue={v.lanes} placeholder="from AEJEA, to KSA" maxLength={600} />
        </Label>
      </div>
      <Checks
        id={`${formId}-legs`}
        label="Legs"
        hint="None ticked: any leg"
        name="legs"
        options={props.options.legs}
        checked={v.legs}
      />
      <Checks
        id={`${formId}-modes`}
        label="Modes"
        hint="None ticked: any mode"
        name="modes"
        options={props.options.modes}
        checked={v.modes}
      />
      <Checks
        id={`${formId}-cargo`}
        label="Cargo"
        hint="None ticked: any cargo. A reefer or dangerous-goods desk takes only that cargo"
        name="cargo"
        options={props.options.cargo}
        checked={v.cargo}
      />
      <Label label="Notes" error={err('notes')} help="Optional: anything the team should know">
        <Textarea name="notes" defaultValue={v.notes} rows={2} maxLength={2000} />
      </Label>
      <div className="set-row-actions">
        <ActingAs actingAs={props.actingAs} />
        {state.error ? (
          <span className="err" role="alert">
            {state.error}
          </span>
        ) : state.done ? (
          <span role="status">
            <Badge tone="ok">{state.done}</Badge>
          </span>
        ) : null}
        <Button href={props.closeHref} variant="ghost">
          Close
        </Button>
        <Button type="submit" variant="secondary" loading={pending}>
          {props.confirmingSuggestion
            ? 'Confirm the tags'
            : props.contactId
              ? 'Save the contact'
              : 'Add the contact'}
        </Button>
      </div>
    </form>
  );
}

/** Set as default, deactivate or reactivate: one row's actions. */
export function ContactActions(props: {
  supplierId: string;
  contactId: string;
  name: string;
  active: boolean;
  isDefault: boolean;
  editHref: string;
  actingAs: string | null;
}) {
  const hidden = (
    <>
      <input type="hidden" name="supplierId" value={props.supplierId} />
      <input type="hidden" name="contactId" value={props.contactId} />
      {props.actingAs ? <input type="hidden" name="operatorConfirmed" value="true" /> : null}
    </>
  );
  return (
    <div className="cluster" style={{ gap: 4 }}>
      <Button href={props.editHref} variant="ghost" size="sm">
        Edit
        <span className="sr-only"> ({props.name})</span>
      </Button>
      {props.active && !props.isDefault ? (
        <form action={setDefaultContactAction}>
          {hidden}
          <Button type="submit" variant="ghost" size="sm">
            Make default
            <span className="sr-only"> ({props.name})</span>
          </Button>
        </form>
      ) : null}
      <form action={setContactActiveAction}>
        {hidden}
        <input type="hidden" name="active" value={props.active ? 'false' : 'true'} />
        {props.active ? (
          <ConfirmButton
            variant="ghost"
            size="sm"
            title={`Deactivate ${props.name}?`}
            confirmLabel="Deactivate"
            description={
              props.isDefault
                ? 'They are no longer asked for rates, and the supplier has no default contact until you set another one. Past requests and replies keep their name.'
                : 'They are no longer asked for rates. Past requests and replies keep their name.'
            }
          >
            Deactivate
            <span className="sr-only"> ({props.name})</span>
          </ConfirmButton>
        ) : (
          <Button type="submit" variant="ghost" size="sm">
            Reactivate
            <span className="sr-only"> ({props.name})</span>
          </Button>
        )}
      </form>
    </div>
  );
}

/** How many of the supplier's contacts are asked for one leg. */
export function PerLegForm(props: { supplierId: string; value: number; actingAs: string | null }) {
  const [state, action, pending] = useActionState<PerLegState, FormData>(setContactsPerLegAction, {
    error: null,
  });
  return (
    <form action={action} className="stack" style={{ gap: 8, maxWidth: 360 }}>
      <input type="hidden" name="supplierId" value={props.supplierId} />
      <Label label="Ask for each leg" help="The best match first, by lane, then priority">
        <Select
          name="contactsPerLeg"
          defaultValue={String(props.value)}
          options={[
            { value: '1', label: 'The top contact only' },
            { value: '2', label: 'The top 2 contacts' },
            { value: '3', label: 'The top 3 contacts' },
          ]}
        />
      </Label>
      <div className="cluster" style={{ gap: 8 }}>
        <ActingAs actingAs={props.actingAs} />
        <Button type="submit" variant="secondary" size="sm" loading={pending}>
          Save
        </Button>
        {state.error ? (
          <span className="err" role="alert">
            {state.error}
          </span>
        ) : state.done ? (
          <span role="status">
            <Badge tone="ok">{state.done}</Badge>
          </span>
        ) : null}
      </div>
    </form>
  );
}

/** A suggestion from past emails: confirm as it is, edit (the form), or dismiss. */
export function SuggestionActions(props: {
  supplierId: string;
  contactId: string;
  name: string;
  editHref: string;
  actingAs: string | null;
}) {
  const hidden = (
    <>
      <input type="hidden" name="supplierId" value={props.supplierId} />
      <input type="hidden" name="contactId" value={props.contactId} />
      {props.actingAs ? <input type="hidden" name="operatorConfirmed" value="true" /> : null}
    </>
  );
  return (
    <div className="cluster" style={{ gap: 4 }}>
      <form action={decideSuggestionAction}>
        {hidden}
        <input type="hidden" name="decision" value="confirm" />
        <Button type="submit" variant="secondary" size="sm">
          Confirm
          <span className="sr-only"> ({props.name})</span>
        </Button>
      </form>
      <Button href={props.editHref} variant="ghost" size="sm">
        Edit
        <span className="sr-only"> ({props.name})</span>
      </Button>
      <form action={decideSuggestionAction}>
        {hidden}
        <input type="hidden" name="decision" value="dismiss" />
        <Button type="submit" variant="ghost" size="sm">
          Dismiss
          <span className="sr-only"> ({props.name})</span>
        </Button>
      </form>
    </div>
  );
}
