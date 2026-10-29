'use client';

import { InputWithSuffix, Label, Switch } from '@marsa/ui';
import { SettingsSection, SwitchRow } from '../_components/rows';
import { SectionForm } from '../_components/section-form';
import { saveDocumentsAction } from './actions';

export interface DocumentValues {
  weightPercent: number;
  weightKg: number;
  volumePercent: number;
  volumeCbm: number;
  pieceCountExact: boolean;
  matchAt: number;
  warnAt: number;
  beforeEta: number;
  beforeEtd: number;
}

// Each row holds a pair: a tolerance in percent and its floor, a name score to match and to flag, the
// chase lead times before arrival and departure (design/screens/Settings rows).
const ROWS: Array<{
  title: string;
  help: string;
  fields: Array<{ key: string; label: string; suffix: string; value: keyof DocumentValues }>;
}> = [
  {
    title: 'Weight tolerance',
    help: 'Weights on two documents may differ by the larger of the two',
    fields: [
      { key: 'weightTolerance.percent', label: 'Weight tolerance', suffix: '%', value: 'weightPercent' },
      { key: 'weightTolerance.absoluteKg', label: 'Weight: or at least', suffix: 'kg', value: 'weightKg' },
    ],
  },
  {
    title: 'Volume tolerance',
    help: 'Volumes on two documents may differ by the larger of the two',
    fields: [
      { key: 'volumeTolerance.percent', label: 'Volume tolerance', suffix: '%', value: 'volumePercent' },
      { key: 'volumeTolerance.absoluteCbm', label: 'Volume: or at least', suffix: 'cbm', value: 'volumeCbm' },
    ],
  },
  {
    title: 'Company names',
    help: 'Similar spelling matches; below the second score a name is flagged',
    fields: [
      { key: 'nameMatch.matchAt', label: 'Names match from', suffix: '%', value: 'matchAt' },
      { key: 'nameMatch.warnAt', label: 'Names flagged below', suffix: '%', value: 'warnAt' },
    ],
  },
  {
    title: 'Chasing missing documents',
    help: 'How long before arrival and departure the Shipment Controller drafts a chase',
    fields: [
      {
        key: 'chaseLeadTimeHours.beforeEta',
        label: 'Chase before arrival',
        suffix: 'hours',
        value: 'beforeEta',
      },
      {
        key: 'chaseLeadTimeHours.beforeEtd',
        label: 'Chase before departure',
        suffix: 'hours',
        value: 'beforeEtd',
      },
    ],
  },
];

export function DocumentsForm({
  values,
  canEdit,
  actingAs,
}: {
  values: DocumentValues;
  canEdit: boolean;
  actingAs: string | null;
}) {
  return (
    <SectionForm action={saveDocumentsAction} canEdit={canEdit} actingAs={actingAs} label="Document checks">
      {({ v, on, err }) => (
        <SettingsSection
          title="Document checks"
          meta="Used by the Documentation Officer on every document, and by the Shipment Controller to time its chases."
        >
          {ROWS.map((row) => (
            <fieldset key={row.title} className="fr wide set-limit">
              <legend className="sr-only">
                {row.title}. {row.help}
              </legend>
              <div className="fr-text" aria-hidden="true">
                <b>{row.title}</b>
                <span>{row.help}</span>
              </div>
              <div className="set-pair">
                {row.fields.map((f) => (
                  <Label key={f.key} label={f.label.replace(/^\w+: /, '')} error={err(f.key)}>
                    <InputWithSuffix
                      name={f.key}
                      suffix={f.suffix}
                      inputMode="decimal"
                      aria-label={f.label}
                      defaultValue={v(f.key, values[f.value] as number)}
                      disabled={!canEdit}
                    />
                  </Label>
                ))}
              </div>
            </fieldset>
          ))}
          <SwitchRow
            label="Piece counts must match exactly"
            help="On: 64 cartons on one document and 46 on another is a mismatch. Off: it is a warning to check"
          >
            <Switch
              name="pieceCountExact"
              label="Piece counts must match exactly"
              defaultChecked={on('pieceCountExact', values.pieceCountExact)}
              disabled={!canEdit}
            />
          </SwitchRow>
        </SettingsSection>
      )}
    </SectionForm>
  );
}
