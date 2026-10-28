'use client';

import { InputWithSuffix, Label, Switch } from '@marsa/ui/legacy';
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

const FIELDS: Array<{
  key: string;
  label: string;
  suffix: string;
  value: keyof DocumentValues;
  help?: string;
}> = [
  { key: 'weightTolerance.percent', label: 'Weight tolerance', suffix: '%', value: 'weightPercent' },
  { key: 'weightTolerance.absoluteKg', label: 'or at least', suffix: 'kg', value: 'weightKg' },
  { key: 'volumeTolerance.percent', label: 'Volume tolerance', suffix: '%', value: 'volumePercent' },
  { key: 'volumeTolerance.absoluteCbm', label: 'or at least', suffix: 'cbm', value: 'volumeCbm' },
  {
    key: 'nameMatch.matchAt',
    label: 'Names match from',
    suffix: '%',
    value: 'matchAt',
    help: 'Similar spelling',
  },
  { key: 'nameMatch.warnAt', label: 'Names flagged below', suffix: '%', value: 'warnAt' },
  { key: 'chaseLeadTimeHours.beforeEta', label: 'Chase before arrival', suffix: 'hours', value: 'beforeEta' },
  {
    key: 'chaseLeadTimeHours.beforeEtd',
    label: 'Chase before departure',
    suffix: 'hours',
    value: 'beforeEtd',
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
        <>
          <div className="st-fields">
            {FIELDS.map((f) => (
              <Label key={f.key} label={f.label} help={f.help} error={err(f.key)}>
                <InputWithSuffix
                  name={f.key}
                  suffix={f.suffix}
                  inputMode="decimal"
                  defaultValue={v(f.key, values[f.value] as number)}
                  disabled={!canEdit}
                />
              </Label>
            ))}
          </div>
          <div className="m-row">
            <div className="m-row-main">
              <span className="m-title" style={{ fontSize: 14 }}>
                Piece counts must match exactly
              </span>
              <span className="m-desc">64 cartons on one document and 46 on another is always flagged</span>
            </div>
            <Switch
              name="pieceCountExact"
              label="Piece counts must match exactly"
              defaultChecked={on('pieceCountExact', values.pieceCountExact)}
              disabled={!canEdit}
            />
          </div>
        </>
      )}
    </SectionForm>
  );
}
