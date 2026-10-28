'use client';

import { Button, Chip, FileDrop, Input, Label, Select } from '@marsa/ui/legacy';
import { useRouter, useSearchParams } from 'next/navigation';
import { useActionState, useState } from 'react';
import { importRateSheetAction, uploadRateSheetAction, type ImportState, type UploadState } from './actions';

const FIELDS = [
  { value: '', label: 'Ignore' },
  { value: 'origin', label: 'Origin' },
  { value: 'destination', label: 'Destination' },
  { value: 'via', label: 'Via' },
  { value: 'carrier', label: 'Carrier' },
  { value: 'service', label: 'Service' },
  { value: 'transitDays', label: 'Transit days' },
  { value: 'currency', label: 'Currency' },
  { value: 'min', label: 'Minimum charge' },
  { value: 'break:0', label: 'Normal (−45)' },
  { value: 'break:45', label: '+45 kg' },
  { value: 'break:100', label: '+100 kg' },
  { value: 'break:300', label: '+300 kg' },
  { value: 'break:500', label: '+500 kg' },
  { value: 'break:1000', label: '+1000 kg' },
  { value: 'fsc', label: 'Fuel surcharge (per kg)' },
  { value: 'ssc', label: 'Security surcharge (per kg)' },
  { value: 'per_20', label: '20′ container' },
  { value: 'per_40', label: '40′ container' },
  { value: 'per_40hc', label: '40′ high cube' },
  { value: 'per_shipment', label: 'Per truck / shipment' },
  { value: 'per_wm', label: 'Per W/M' },
  { value: 'validFrom', label: 'Valid from' },
  { value: 'validTo', label: 'Valid to' },
];

interface WizardProps {
  carriers: Array<{ id: string; name: string }>;
  currency: string;
  today: string;
  actingAs: string | null;
  /** Spreadsheets that came by email and were read as rate sheets. */
  emailed: Array<{ fileId: string; filename: string; from: string; received: string }>;
  /** The sheet being replaced: its details fill the form and it ends when the new one starts. */
  replacing: { id: string; name: string; carrierId: string | null; mode: string; currency: string } | null;
}

/** Upload → check the mapping → import, with the row errors at the end (02 §2.11.2). */
export function ImportWizard(props: WizardProps) {
  // A new key starts the next import from an empty wizard (the action states have no reset).
  const [round, setRound] = useState(0);
  const router = useRouter();
  const params = useSearchParams();
  return (
    <WizardSteps
      key={round}
      {...props}
      onDone={() => {
        setRound((r) => r + 1);
        // A replacement is done once: the next import starts as a new sheet.
        if (params.has('replace')) router.replace('/app/settings/rate-sheets');
      }}
    />
  );
}

function WizardSteps({
  carriers,
  currency,
  today,
  actingAs,
  emailed,
  replacing,
  onDone,
}: WizardProps & { onDone: () => void }) {
  const [upload, uploadAction, uploading] = useActionState<UploadState, FormData>(uploadRateSheetAction, {
    error: null,
  });
  const [result, importAction, importing] = useActionState<ImportState, FormData>(importRateSheetAction, {
    error: null,
  });
  const [mapping, setMapping] = useState<Record<number, string | null>>({});
  const [chosen, setChosen] = useState<File | null>(null);
  const [rejected, setRejected] = useState<string | null>(null);
  const current = { ...(upload.mapping ?? {}), ...mapping };
  const confirm = actingAs ? (
    <label className="m-cluster" style={{ gap: 6, fontSize: 12.5 }}>
      <input type="checkbox" name="operatorConfirmed" value="true" required />
      As {actingAs}
    </label>
  ) : null;

  if (result.imported !== undefined) {
    return (
      <div className="m-stack" style={{ gap: 12 }} role="status">
        <Chip tone="ok">
          {result.imported} rates imported on {result.lanes} lanes
        </Chip>
        {result.errors && result.errors.length > 0 ? (
          <div className="m-stack" style={{ gap: 6 }}>
            <span className="m-title" style={{ fontSize: 14 }}>
              {result.errors.length} rows were not imported
              {result.sheetId ? (
                <>
                  {' · '}
                  <a
                    href={`/app/settings/rate-sheets/${result.sheetId}/errors`}
                    download
                    style={{ fontSize: 13 }}
                  >
                    Download the list
                  </a>
                </>
              ) : null}
            </span>
            <ul className="m-stack" style={{ gap: 2, margin: 0, paddingLeft: 18, fontSize: 13 }}>
              {result.errors.map((e) => (
                <li key={`${e.row}-${e.message}`}>
                  Row {e.row}: {e.message}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <Button variant="secondary" onClick={onDone}>
          Done
        </Button>
      </div>
    );
  }

  if (!upload.headers) {
    return (
      <form
        key="upload"
        action={(fd) => {
          if (chosen) fd.set('file', chosen);
          uploadAction(fd);
        }}
        className="m-stack"
        style={{ gap: 12 }}
      >
        <FileDrop
          label={chosen ? chosen.name : 'Drop the rate sheet here or choose a file'}
          hint="An .xlsx or .csv file, one row per lane, up to 10 MB"
          accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
          maxBytes={10 * 1024 * 1024}
          onFiles={(files) => {
            setRejected(null);
            setChosen(files[0] ?? null);
          }}
          onReject={setRejected}
        />
        {emailed.length > 0 ? (
          <div className="m-stack" style={{ gap: 6 }}>
            <span className="m-meta">Or use a sheet that came by email</span>
            <ul className="m-stack" style={{ gap: 6, margin: 0, padding: 0, listStyle: 'none' }}>
              {emailed.map((f) => (
                <li
                  key={f.fileId}
                  className="m-cluster"
                  style={{ gap: 10, justifyContent: 'space-between', flexWrap: 'wrap' }}
                >
                  <span className="m-stack" style={{ gap: 2, minWidth: 0 }}>
                    <span style={{ overflowWrap: 'anywhere' }}>{f.filename}</span>
                    <span className="m-meta">
                      {f.from} · {f.received}
                    </span>
                  </span>
                  <Button
                    type="submit"
                    name="emailFileId"
                    value={f.fileId}
                    size="sm"
                    disabled={uploading}
                    aria-label={`Use this: ${f.filename}`}
                  >
                    Use this
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="m-cluster" style={{ gap: 10, justifyContent: 'flex-end' }}>
          {confirm}
          {(rejected ?? upload.error) ? (
            <span className="m-field-error" role="alert">
              {rejected ?? upload.error}
            </span>
          ) : null}
          <Button
            type="submit"
            variant="primary"
            loading={uploading}
            disabled={!chosen}
            disabledReason="Choose a spreadsheet first"
          >
            Read the sheet
          </Button>
        </div>
      </form>
    );
  }

  return (
    // Its own form element: React resets the upload form after its action, which must not touch this one.
    <form key="mapping" action={importAction} className="m-stack" style={{ gap: 14 }}>
      <input type="hidden" name="fileId" value={upload.fileId} />
      <input type="hidden" name="sheetName" value={upload.sheetName} />
      {replacing ? <input type="hidden" name="replacesId" value={replacing.id} /> : null}
      <input
        type="hidden"
        name="mapping"
        value={JSON.stringify(Object.fromEntries(Object.entries(current).map(([k, v]) => [k, v || null])))}
      />
      <span className="m-meta">
        {upload.filename} · sheet “{upload.sheetName}”
        {upload.template
          ? ` · mapping from the saved template “${upload.template}”`
          : ' · check each column below'}
      </span>
      <div className="m-tablewrap" tabIndex={0}>
        <table className="m-table">
          <caption className="m-sr">Columns and the first rows</caption>
          <thead>
            <tr>
              {upload.headers.map((h, i) => (
                <th key={i} scope="col">
                  <span className="m-stack" style={{ gap: 4 }}>
                    <span>{h || `Column ${i + 1}`}</span>
                    <Select
                      aria-label={`Column ${h || i + 1} is`}
                      value={current[i] ?? ''}
                      onChange={(ev) => setMapping((m) => ({ ...m, [i]: ev.target.value || null }))}
                      options={FIELDS}
                    />
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(upload.preview ?? []).map((row, r) => (
              <tr key={r}>
                {upload.headers!.map((_h, i) => (
                  <td key={i} className="m-num">
                    {row[i] ?? ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="st-fields">
        <Label label="Name">
          <Input
            name="name"
            defaultValue={replacing?.name ?? upload.filename?.replace(/\.(xlsx|csv)$/i, '')}
            required
            maxLength={120}
          />
        </Label>
        <Label label="Carrier" help="Optional">
          <Select
            name="carrierId"
            placeholder="Several carriers"
            defaultValue={replacing?.carrierId ?? undefined}
            options={carriers.map((c) => ({ value: c.id, label: c.name }))}
          />
        </Label>
        <Label label="Mode">
          <Select
            name="mode"
            defaultValue={replacing?.mode ?? 'air'}
            options={[
              { value: 'air', label: 'Air' },
              { value: 'sea_fcl', label: 'Sea FCL' },
              { value: 'sea_lcl', label: 'Sea LCL' },
              { value: 'road', label: 'Road' },
            ]}
          />
        </Label>
        <Label label="Currency">
          <Input name="currency" defaultValue={replacing?.currency ?? currency} maxLength={3} required />
        </Label>
        <Label label="Valid from">
          <Input type="date" name="validFrom" defaultValue={today} required />
        </Label>
        <Label label="Valid to">
          <Input type="date" name="validTo" required />
        </Label>
      </div>
      <label className="m-cluster" style={{ gap: 8, fontSize: 13.5 }}>
        <input type="checkbox" name="saveTemplate" defaultChecked />
        Remember this mapping for this carrier’s sheets
      </label>
      {replacing ? <span className="m-meta">{replacing.name} stops when this sheet starts.</span> : null}
      <div className="m-cluster" style={{ gap: 10, justifyContent: 'flex-end' }}>
        {confirm}
        {result.error ? (
          <span className="m-field-error" role="alert">
            {result.error}
          </span>
        ) : null}
        <Button type="submit" variant="primary" loading={importing}>
          Import rates
        </Button>
      </div>
    </form>
  );
}
