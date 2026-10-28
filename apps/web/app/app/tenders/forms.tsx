'use client';

import type { Mode } from '@marsa/core/enums';
import type { TenderMapping } from '@marsa/core/tender';
import { Button, Chip, Dialog, FileDrop, Input, Label, Select } from '@marsa/ui/legacy';
import { useActionState, useState } from 'react';
import {
  confirmMappingAction,
  editPriceAction,
  prepareSubmissionAction,
  retryTenderAction,
  sendGapsAction,
  startTenderFromEmailAction,
  uploadTenderAction,
  type TenderActionState,
} from './actions';
import { FIELD_OPTIONS, MODE_OPTIONS, fieldsOf } from './_lib/view';

const initial: TenderActionState = { error: null };

function OperatorConfirm({ name }: { name: string | null }) {
  return name ? (
    <label className="m-cluster" style={{ gap: 8, fontSize: 13 }}>
      <input type="checkbox" name="operatorConfirmed" value="true" required />I am acting as {name}
    </label>
  ) : null;
}

function Outcome({ state }: { state: TenderActionState }) {
  if (state.error)
    return (
      <span className="m-field-error" role="alert">
        {state.error}
      </span>
    );
  return state.done ? (
    <span className="m-meta" role="status">
      {state.done}
    </span>
  ) : null;
}

/** "Upload a tender": the customer's file, its name, the customer and the deadline (02 §3.12 trigger). */
export function UploadTenderButton({
  customers,
  actingAs,
  size = 'md',
}: {
  customers: Array<{ id: string; name: string }>;
  actingAs: string | null;
  size?: 'md' | 'lg';
}) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [rejected, setRejected] = useState<string | null>(null);
  const [state, action, pending] = useActionState(uploadTenderAction, initial);
  return (
    <>
      <Button variant="primary" size={size} onClick={() => setOpen(true)}>
        Upload a tender
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Upload a tender"
        description="The customer's own Excel file. The Tender Analyst reads it and suggests which column is which."
      >
        <form
          action={(fd) => {
            if (file) fd.set('file', file);
            action(fd);
          }}
          className="m-stack"
          style={{ gap: 12 }}
        >
          <FileDrop
            label={file ? file.name : 'Drop the tender file here or choose it'}
            hint="An .xlsx file, up to 15 MB"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            maxBytes={15 * 1024 * 1024}
            onFiles={(files) => {
              setRejected(null);
              setFile(files[0] ?? null);
            }}
            onReject={setRejected}
          />
          <Label label="Name">
            <Input
              name="name"
              required
              maxLength={160}
              defaultValue={file ? file.name.replace(/\.xlsx$/i, '') : ''}
              key={file?.name ?? 'none'}
            />
          </Label>
          <Label label="Customer">
            <Select
              name="customerId"
              placeholder="Choose the customer"
              options={customers.map((c) => ({ value: c.id, label: c.name }))}
            />
          </Label>
          <Label label="Deadline" help="Optional: the day the customer wants it back">
            <Input type="date" name="deadline" />
          </Label>
          <OperatorConfirm name={actingAs} />
          {rejected ? (
            <span className="m-field-error" role="alert">
              {rejected}
            </span>
          ) : (
            <Outcome state={state} />
          )}
          <div className="m-cluster" style={{ gap: 8, justifyContent: 'flex-end' }}>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={pending} disabled={!file}>
              Read the file
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

export interface ReviewSheet {
  name: string;
  headerRow: number;
  headers: string[];
  preview: string[][];
  /** The first rows of the sheet: choosing another header row redraws the grid from them. */
  top: string[][];
  rows: number;
  mapping: TenderMapping | null;
  confidence: Record<string, number>;
  notes: string | null;
}

/**
 * Step 1, the columns (02 §3.12 UI): for each sheet, the field of every column with the AI's suggestion
 * and its confidence, ten rows to check against, the sheet's mode, then the margin strategy.
 */
export function MappingReview({
  tenderId,
  sheets,
  currency,
  defaultMarkup,
  actingAs,
}: {
  tenderId: string;
  sheets: ReviewSheet[];
  currency: string;
  defaultMarkup: number;
  actingAs: string | null;
}) {
  const [choices, setChoices] = useState(() =>
    sheets.map((s) => ({
      name: s.name,
      include: s.mapping !== null,
      headerRow: s.headerRow,
      fields: s.mapping ? fieldsOf(s.mapping) : ({} as Record<number, string>),
      defaultMode: (s.mapping?.defaultMode ?? null) as Mode | null,
    })),
  );
  const [markup, setMarkup] = useState('');
  const [discountVolume, setDiscountVolume] = useState('');
  const [discountPoints, setDiscountPoints] = useState('');
  const [cur, setCur] = useState(currency);
  const [state, action, pending] = useActionState(confirmMappingAction, initial);
  const set = (i: number, patch: Partial<(typeof choices)[number]>) =>
    setChoices((c) => c.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const payload = JSON.stringify({
    tenderId,
    sheets: choices,
    markupPercent: markup.trim() === '' ? null : Number(markup),
    volumeDiscount:
      discountVolume.trim() && discountPoints.trim()
        ? { minVolume: Number(discountVolume), reducePoints: Number(discountPoints) }
        : null,
    currency: cur.trim().toUpperCase(),
  });
  return (
    <form action={action} className="m-stack" style={{ gap: 18 }}>
      <input type="hidden" name="payload" value={payload} />
      {sheets.map((s, i) => {
        const choice = choices[i]!;
        const headers = s.top[choice.headerRow] ?? s.headers;
        const preview = s.top.length ? s.top.slice(choice.headerRow + 1, choice.headerRow + 11) : s.preview;
        const width = Math.max(headers.length, ...preview.map((r) => r.length));
        const columns = Array.from({ length: width }, (_, c) => headers[c] ?? '');
        return (
          <section key={s.name} aria-label={`Sheet ${s.name}`} className="m-stack" style={{ gap: 10 }}>
            <div className="m-cluster" style={{ gap: 12, justifyContent: 'space-between' }}>
              <label className="m-cluster" style={{ gap: 8 }}>
                <input
                  type="checkbox"
                  checked={choice.include}
                  onChange={(e) => set(i, { include: e.target.checked })}
                />
                <strong>{s.name}</strong>
                <span className="m-meta">{s.rows} rows</span>
              </label>
              {s.top.length > 1 ? (
                <Label label="Header row" hideLabel>
                  <Select
                    aria-label={`Header row of ${s.name}`}
                    value={String(choice.headerRow)}
                    onChange={(e) => set(i, { headerRow: Number(e.target.value) })}
                    options={s.top.map((row, r) => ({
                      value: String(r),
                      label: `Header on row ${r + 1}: ${row.filter(Boolean).slice(0, 3).join(', ').slice(0, 40)}`,
                    }))}
                  />
                </Label>
              ) : null}
              {Object.values(choice.fields).includes('mode') ? null : (
                <Label label="Mode of this sheet" hideLabel>
                  <Select
                    aria-label={`Mode of ${s.name}`}
                    value={choice.defaultMode ?? ''}
                    placeholder="Mode of this sheet"
                    onChange={(e) => set(i, { defaultMode: (e.target.value || null) as Mode | null })}
                    options={MODE_OPTIONS}
                  />
                </Label>
              )}
            </div>
            {s.notes ? <span className="m-meta">{s.notes}</span> : null}
            <div className="m-tablewrap" tabIndex={0}>
              <table className="m-table">
                <caption className="m-sr">Columns of {s.name} and the first rows</caption>
                <thead>
                  <tr>
                    {columns.map((h, c) => {
                      const confidence = s.confidence[String(c)];
                      return (
                        <th key={c} scope="col" style={{ verticalAlign: 'top' }}>
                          <span className="m-stack" style={{ gap: 4, minWidth: 120 }}>
                            <span>{h || `Column ${c + 1}`}</span>
                            <Select
                              aria-label={`Column ${h || c + 1} of ${s.name} is`}
                              value={choice.fields[c] ?? ''}
                              onChange={(e) => set(i, { fields: { ...choice.fields, [c]: e.target.value } })}
                              options={FIELD_OPTIONS}
                            />
                            {confidence !== undefined && choice.fields[c] ? (
                              <span className="m-meta" style={{ fontSize: 11.5 }}>
                                Suggested · {Math.round(confidence * 100)}% sure
                              </span>
                            ) : null}
                          </span>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {preview.map((row, r) => (
                    <tr key={r}>
                      {columns.map((_h, c) => (
                        <td key={c}>{row[c] ?? ''}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
      <section aria-label="Margin strategy" className="m-stack" style={{ gap: 8 }}>
        <h3 className="m-h3" style={{ margin: 0 }}>
          Margin
        </h3>
        <div className="st-fields">
          <Label label="Markup for this tender" help={`Empty: the customer's rules, else ${defaultMarkup}%`}>
            <Input
              inputMode="decimal"
              value={markup}
              onChange={(e) => setMarkup(e.target.value)}
              placeholder={`${defaultMarkup}`}
              aria-label="Markup percent for this tender"
            />
          </Label>
          <Label label="Volume discount from" help="Annual volume at which the markup is lowered">
            <Input
              inputMode="numeric"
              value={discountVolume}
              onChange={(e) => setDiscountVolume(e.target.value)}
            />
          </Label>
          <Label label="Lower the markup by" help="Points, never under the minimum margin">
            <Input
              inputMode="decimal"
              value={discountPoints}
              onChange={(e) => setDiscountPoints(e.target.value)}
            />
          </Label>
          <Label label="Currency of the prices">
            <Input value={cur} maxLength={3} onChange={(e) => setCur(e.target.value)} />
          </Label>
        </div>
      </section>
      <div className="m-cluster" style={{ gap: 10, justifyContent: 'flex-end' }}>
        <OperatorConfirm name={actingAs} />
        <Outcome state={state} />
        <Button type="submit" variant="primary" size="lg" loading={pending}>
          Price the lanes
        </Button>
      </div>
    </form>
  );
}

/** The suggested columns, confirmed as they are (on a phone, where the grid does not fit). */
export function ConfirmAsSuggested({
  tenderId,
  sheets,
  currency,
  actingAs,
}: {
  tenderId: string;
  sheets: ReviewSheet[];
  currency: string;
  actingAs: string | null;
}) {
  const [state, action, pending] = useActionState(confirmMappingAction, initial);
  const payload = JSON.stringify({
    tenderId,
    sheets: sheets.map((s) => ({
      name: s.name,
      include: s.mapping !== null,
      headerRow: s.headerRow,
      fields: s.mapping ? fieldsOf(s.mapping) : {},
      defaultMode: s.mapping?.defaultMode ?? null,
    })),
    markupPercent: null,
    volumeDiscount: null,
    currency,
  });
  return (
    <form action={action} className="m-stack" style={{ gap: 8 }}>
      <input type="hidden" name="payload" value={payload} />
      <OperatorConfirm name={actingAs} />
      <Outcome state={state} />
      <Button type="submit" variant="primary" size="lg" block loading={pending}>
        Price with these columns
      </Button>
    </form>
  );
}

/** A price in the review grid, edited in place (02 §3.12 UI step 3). */
export function LanePrice({
  tenderId,
  laneId,
  band,
  text,
  label,
  actingAs,
}: {
  tenderId: string;
  laneId: string;
  band: number;
  /** "USD 2,303", or null for a gap. */
  text: string | null;
  label: string;
  actingAs: string | null;
}) {
  const [editing, setEditing] = useState(false);
  const [state, action, pending] = useActionState(async (prev: TenderActionState, fd: FormData) => {
    const next = await editPriceAction(prev, fd);
    if (!next.error) setEditing(false);
    return next;
  }, initial);
  if (!editing)
    return (
      <span className="m-cluster" style={{ gap: 6, justifyContent: 'flex-end' }}>
        <span className="m-num">{text ?? '—'}</span>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setEditing(true)}
          aria-label={`Edit the price of ${label}`}
        >
          {text ? 'Edit' : 'Add price'}
        </Button>
      </span>
    );
  return (
    <form action={action} className="m-cluster" style={{ gap: 6, justifyContent: 'flex-end' }}>
      <input type="hidden" name="tenderId" value={tenderId} />
      <input type="hidden" name="laneId" value={laneId} />
      <input type="hidden" name="band" value={band} />
      <Input
        name="price"
        inputMode="decimal"
        required
        autoFocus
        aria-label={`New price for ${label}`}
        style={{ width: 96 }}
      />
      {actingAs ? <input type="hidden" name="operatorConfirmed" value="true" /> : null}
      <Button type="submit" size="sm" variant="primary" loading={pending}>
        Save
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
        Cancel
      </Button>
      <Outcome state={state} />
    </form>
  );
}

function OneClick({
  action,
  tenderId,
  label,
  variant = 'secondary',
  size = 'md',
  actingAs,
  block,
}: {
  action: (prev: TenderActionState, fd: FormData) => Promise<TenderActionState>;
  tenderId: string;
  label: string;
  variant?: 'primary' | 'secondary';
  size?: 'md' | 'lg';
  actingAs: string | null;
  block?: boolean;
}) {
  const [state, run, pending] = useActionState(action, initial);
  return (
    <form action={run} className="m-stack" style={{ gap: 6 }}>
      <input type="hidden" name="tenderId" value={tenderId} />
      <OperatorConfirm name={actingAs} />
      <Button type="submit" variant={variant} size={size} loading={pending} block={block}>
        {label}
      </Button>
      <Outcome state={state} />
    </form>
  );
}

export const SendGapsButton = (p: {
  tenderId: string;
  gaps: number;
  actingAs: string | null;
  block?: boolean;
}) => (
  <OneClick
    action={sendGapsAction}
    label={`Send ${p.gaps} ${p.gaps === 1 ? 'gap' : 'gaps'} to partners`}
    {...p}
  />
);

export const PrepareSubmissionButton = (p: {
  tenderId: string;
  actingAs: string | null;
  block?: boolean;
}) => (
  <OneClick
    action={prepareSubmissionAction}
    label="Prepare the submission"
    variant="primary"
    size="lg"
    {...p}
  />
);

export const RetryButton = (p: { tenderId: string; actingAs: string | null }) => (
  <OneClick action={retryTenderAction} label="Try again" variant="primary" {...p} />
);

export function GapCount({ gaps }: { gaps: number }) {
  return gaps ? (
    <Chip tone="warn">
      {gaps} {gaps === 1 ? 'gap' : 'gaps'}
    </Chip>
  ) : (
    <Chip tone="ok">No gaps</Chip>
  );
}

/** "Start tender" next to a spreadsheet attachment (02 §3.12 trigger). */
export function StartTenderButton({
  messageId,
  fileId,
  actingAs,
}: {
  messageId: string;
  fileId: string;
  actingAs: string | null;
}) {
  const [state, run, pending] = useActionState(startTenderFromEmailAction, initial);
  return (
    <form action={run} className="m-cluster" style={{ gap: 6 }}>
      <input type="hidden" name="messageId" value={messageId} />
      <input type="hidden" name="fileId" value={fileId} />
      <OperatorConfirm name={actingAs} />
      <Button type="submit" size="sm" variant="secondary" loading={pending}>
        Start tender
      </Button>
      <Outcome state={state} />
    </form>
  );
}
