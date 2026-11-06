'use client';

import {
  Badge,
  Button,
  Checkbox,
  ConfirmButton,
  FileDrop,
  Input,
  Label,
  Select,
  Switch,
  Textarea,
} from '@marsa/ui';
import { useActionState, useState } from 'react';
import {
  importPartnersAction,
  removePartnerAction,
  saveProcurementAction,
  savePartnerAction,
  type ImportState,
  type PartnerState,
  type ProcurementSettingsState,
} from './actions';

export interface PartnerValues {
  id: string | null;
  name: string;
  country: string;
  covers: string;
  services: string[];
  emails: string;
  preferred: boolean;
  language: string;
  type: string;
}

/** What kind of supplier (B251): it decides which requests they are asked for. */
const TYPES = [
  { value: 'agent', label: 'Overseas agent' },
  { value: 'carrier', label: 'Shipping line' },
  { value: 'nvocc', label: 'NVOCC' },
  { value: 'airline', label: 'Airline' },
  { value: 'trucker', label: 'Trucker' },
  { value: 'customs_broker', label: 'Customs broker' },
];

const SERVICES = [
  { value: 'customs', label: 'Customs clearance' },
  { value: 'door_delivery', label: 'Door delivery' },
  { value: 'trucking', label: 'Trucking' },
];
const LANGUAGES = [
  { value: 'en', label: 'English' },
  { value: 'ar', label: 'Arabic' },
];

/** The spreadsheet the import reads, as a file to fill in. */
const TEMPLATE = [
  'Name,Type,Country,Covers,Services,Email,Preferred,Language',
  'Example Freight Kenya,Agent,KE,"East Africa, TZ, UG","customs, door delivery",rates@example-kenya.com,yes,English',
  'Example Lines,NVOCC,AE,,,pricing@example-lines.com,no,English',
].join('\r\n');

/** Add or change one partner; a partner on file can be removed from here. */
export function PartnerForm({ partner, actingAs }: { partner: PartnerValues; actingAs: string | null }) {
  const [state, action, pending] = useActionState<PartnerState, FormData>(savePartnerAction, { error: null });
  const err = (k: string) => state.fieldErrors?.[k];
  // A refused save comes back with what was typed; the key makes the inputs take it as their defaults.
  const v = state.submitted ?? partner;
  return (
    <>
      <form
        key={JSON.stringify(state.submitted ?? {})}
        action={action}
        className="set-inset"
        aria-label={partner.id ? `Change ${partner.name}` : 'Add a partner'}
      >
        {partner.id ? <input type="hidden" name="id" value={partner.id} /> : null}
        <div className="set-inset-fields">
          <Label label="Name" error={err('name')}>
            <Input
              name="name"
              defaultValue={v.name}
              placeholder="Nairobi Freight Partners"
              maxLength={160}
              required
            />
          </Label>
          <Label
            label="Type"
            error={err('type')}
            help="Shipping lines, NVOCCs and airlines are asked by lane; agents, truckers and customs brokers by country"
          >
            <Select name="type" defaultValue={v.type} options={TYPES} />
          </Label>
          <Label label="Country" error={err('country')} help="Where they are: KE or Kenya">
            <Input name="country" defaultValue={v.country} placeholder="KE" maxLength={60} required />
          </Label>
          <Label
            label="Also covers"
            error={err('covers')}
            help="Countries or regions: East Africa, GCC, KSA, Europe, India, TZ…"
          >
            <Input name="covers" defaultValue={v.covers} placeholder="East Africa, TZ" />
          </Label>
          <Label
            label="Emails"
            error={err('emails')}
            help="Each address is a contact; set who handles which leg on the supplier's page"
          >
            <Input
              name="emails"
              defaultValue={v.emails}
              placeholder="rates@partner.com"
              inputMode="email"
              required
            />
          </Label>
          <Label label="Language" error={err('language')}>
            <Select name="language" defaultValue={v.language} options={LANGUAGES} />
          </Label>
        </div>
        <div
          className="flbl"
          role="group"
          aria-labelledby="partner-services"
          aria-describedby="partner-services-hint"
        >
          <span id="partner-services">Services</span>
          <div className="set-checks">
            {SERVICES.map((s) => (
              <Checkbox
                key={s.value}
                name="services"
                value={s.value}
                label={s.label}
                defaultChecked={v.services.includes(s.value)}
              />
            ))}
          </div>
          {err('services') ? (
            <span className="err" role="alert">
              {err('services')}
            </span>
          ) : (
            <span className="hint" id="partner-services-hint">
              None ticked: a general agent, asked for anything
            </span>
          )}
        </div>
        <Switch name="preferred" label="Preferred: asked first" showLabel defaultChecked={v.preferred} />
        <div className="set-row-actions">
          {actingAs ? (
            <label className="set-as">
              <input type="checkbox" name="operatorConfirmed" value="true" required />
              As {actingAs}
            </label>
          ) : null}
          {state.error ? (
            <span className="err" role="alert">
              {state.error}
            </span>
          ) : state.done ? (
            <span role="status">
              <Badge tone="ok">{state.done}</Badge>
            </span>
          ) : null}
          <Button href="/app/settings/partners" variant="ghost">
            Close
          </Button>
          <Button type="submit" variant="secondary" loading={pending}>
            {partner.id ? 'Save the partner' : 'Add the partner'}
          </Button>
        </div>
      </form>
      {partner.id ? (
        <form action={removePartnerAction} className="set-row-actions set-after">
          <input type="hidden" name="id" value={partner.id} />
          {actingAs ? <input type="hidden" name="operatorConfirmed" value="true" /> : null}
          <ConfirmButton
            variant="ghost"
            size="sm"
            title={`Remove ${partner.name}?`}
            description="They are no longer asked for rates. Requests and replies already on file keep their name."
          >
            Remove from the list
          </ConfirmButton>
        </form>
      ) : null}
    </>
  );
}

/** A partner list from a spreadsheet saved as CSV: new names added, known ones updated. */
export function PartnerImport({ actingAs }: { actingAs: string | null }) {
  const [state, action, pending] = useActionState<ImportState, FormData>(importPartnersAction, {
    error: null,
  });
  const [file, setFile] = useState<File | null>(null);
  const [rejected, setRejected] = useState<string | null>(null);
  return (
    <form
      action={(fd) => {
        if (file) fd.set('file', file);
        action(fd);
      }}
      className="set-inset"
      aria-label="Import partners"
    >
      <FileDrop
        label={file ? file.name : 'Drop the partner list here or choose a file'}
        hint="A spreadsheet saved as CSV, one partner per row: Name, Country, Covers, Services, Email, Preferred."
        accept=".csv,text/csv"
        maxBytes={2 * 1024 * 1024}
        onFiles={(files) => {
          setFile(files[0] ?? null);
          setRejected(null);
        }}
        onReject={setRejected}
      />
      <div className="set-row-actions">
        <a
          className="lnk set-grow"
          download="partners-template.csv"
          href={`data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`}
        >
          Download the template
        </a>
        {actingAs ? (
          <label className="set-as">
            <input type="checkbox" name="operatorConfirmed" value="true" required />
            As {actingAs}
          </label>
        ) : null}
        <Button type="submit" variant="secondary" disabled={!file} loading={pending}>
          Import partners
        </Button>
      </div>
      {rejected || state.error ? (
        <p className="err" role="alert">
          {rejected ?? state.error}
        </p>
      ) : state.done ? (
        <p role="status">
          <Badge tone="ok">{state.done}</Badge>
        </p>
      ) : null}
      {state.refused?.length ? (
        <ul className="meta" aria-label="Rows not imported">
          {state.refused.slice(0, 20).map((r) => (
            <li key={r}>{r}</li>
          ))}
          {state.refused.length > 20 ? <li>and {state.refused.length - 20} more</li> : null}
        </ul>
      ) : null}
    </form>
  );
}

export interface ProcurementValues {
  partnersPerRequest: number;
  responseDeadlineBusinessHours: number;
  followUpAfterBusinessHours: number;
  minResponsesToProceed: number;
  surchargeClause: string;
}

/** How suppliers are asked (M15, B253–B255): one audited settings change. */
export function ProcurementSettingsForm({
  values,
  actingAs,
  canEdit,
}: {
  values: ProcurementValues;
  actingAs: string | null;
  canEdit: boolean;
}) {
  const [state, action, pending] = useActionState<ProcurementSettingsState, FormData>(saveProcurementAction, {
    error: null,
  });
  const err = (k: string) => state.fieldErrors?.[k];
  return (
    <form action={action} className="set-inset" aria-label="How suppliers are asked">
      <div className="set-inset-fields">
        <Label label="Suppliers per request" error={err('partnersPerRequest')} help="3 to 5 is usual">
          <Input
            name="partnersPerRequest"
            type="number"
            min={1}
            max={10}
            defaultValue={values.partnersPerRequest}
            disabled={!canEdit}
          />
        </Label>
        <Label
          label="Follow up after (working hours)"
          error={err('followUpAfterBusinessHours')}
          help="A polite reminder to suppliers who have not answered; still nothing after another wait, a person is told"
        >
          <Input
            name="followUpAfterBusinessHours"
            type="number"
            min={1}
            max={72}
            defaultValue={values.followUpAfterBusinessHours}
            disabled={!canEdit}
          />
        </Label>
        <Label
          label="Price the quote after (working hours)"
          error={err('responseDeadlineBusinessHours')}
          help="Then the quote is drafted from the offers in"
        >
          <Input
            name="responseDeadlineBusinessHours"
            type="number"
            min={1}
            max={72}
            defaultValue={values.responseDeadlineBusinessHours}
            disabled={!canEdit}
          />
        </Label>
        <Label
          label="Or once this many offers are in"
          error={err('minResponsesToProceed')}
          help="Later offers are still compared, and kept in rate memory"
        >
          <Input
            name="minResponsesToProceed"
            type="number"
            min={1}
            max={10}
            defaultValue={values.minResponsesToProceed}
            disabled={!canEdit}
          />
        </Label>
      </div>
      <Label
        label="Surcharge clause in quotes from supplier offers"
        error={err('surchargeClause')}
        help="Added to every such quote. Leave empty to say nothing."
      >
        <Textarea
          name="surchargeClause"
          rows={2}
          defaultValue={values.surchargeClause}
          maxLength={300}
          disabled={!canEdit}
        />
      </Label>
      <fieldset className="ap-fieldset" aria-describedby="supervision-hint">
        <legend className="flbl">How much the Procurement Officer does alone</legend>
        <label className="check">
          <input type="radio" name="supervisionView" value="copilot" defaultChecked disabled={!canEdit} />
          <span>
            <strong>Co-pilot</strong>: you approve every batch of rate requests before it goes out
          </span>
        </label>
        <label className="check">
          <input type="radio" name="supervisionView" value="supervised" disabled />
          <span>
            Supervised: routine requests go out on their own, special cargo waits for you{' '}
            <Badge tone="muted">Not available yet</Badge>
          </span>
        </label>
        <label className="check">
          <input type="radio" name="supervisionView" value="autonomous" disabled />
          <span>
            Autonomous: requests and follow-ups go out on their own{' '}
            <Badge tone="muted">Not available yet</Badge>
          </span>
        </label>
        <span className="hint" id="supervision-hint">
          Nothing goes to a supplier without a person’s approval for now.
        </span>
      </fieldset>
      {canEdit ? (
        <div className="set-row-actions">
          {actingAs ? (
            <label className="set-as">
              <input type="checkbox" name="operatorConfirmed" value="true" required />
              As {actingAs}
            </label>
          ) : null}
          {state.error ? (
            <span className="err" role="alert">
              {state.error}
            </span>
          ) : state.done ? (
            <span role="status">
              <Badge tone="ok">{state.done}</Badge>
            </span>
          ) : null}
          <Button type="submit" variant="secondary" loading={pending}>
            Save
          </Button>
        </div>
      ) : null}
    </form>
  );
}
