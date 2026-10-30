'use client';

import type { Mode } from '@marsa/core/enums';
import type { TenderMapping } from '@marsa/core/tender';
import { Button, DateInput, Dialog, FileDrop, IconTile, Input, Label, Select } from '@marsa/ui';
import { Sheet, Upload } from 'lucide-react';
import { useActionState, useRef, useState } from 'react';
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

const XLSX = '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MAX_BYTES = 15 * 1024 * 1024;

function OperatorConfirm({ name }: { name: string | null }) {
  return name ? (
    <label className="check">
      <input type="checkbox" name="operatorConfirmed" value="true" required />I am acting as {name}
    </label>
  ) : null;
}

function Outcome({ state }: { state: TenderActionState }) {
  if (state.error)
    return (
      <span className="ap-err" role="alert">
        {state.error}
      </span>
    );
  return state.done ? (
    <span className="meta" role="status">
      {state.done}
    </span>
  ) : null;
}

type Customers = Array<{ id: string; name: string }>;

/** The upload form: the customer's file, its name, the customer and the deadline (02 §3.12 trigger). */
function UploadTenderDialog({
  open,
  onClose,
  file,
  onFile,
  customers,
  actingAs,
}: {
  open: boolean;
  onClose: () => void;
  file: File | null;
  onFile: (file: File | null) => void;
  customers: Customers;
  actingAs: string | null;
}) {
  const [rejected, setRejected] = useState<string | null>(null);
  const [state, action, pending] = useActionState(uploadTenderAction, initial);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Upload a tender"
      description="The customer's own Excel file. The Tender Analyst reads it and suggests which column is which."
    >
      <form
        action={(fd) => {
          if (file) fd.set('file', file);
          action(fd);
        }}
        className="stack"
        style={{ gap: 12 }}
      >
        <FileDrop
          label={file ? file.name : 'Drop the tender file here or choose it'}
          hint="An .xlsx file, up to 15 MB"
          accept={XLSX}
          maxBytes={MAX_BYTES}
          onFiles={(files) => {
            setRejected(null);
            onFile(files[0] ?? null);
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
          <DateInput name="deadline" />
        </Label>
        <OperatorConfirm name={actingAs} />
        {rejected ? (
          <span className="ap-err" role="alert">
            {rejected}
          </span>
        ) : (
          <Outcome state={state} />
        )}
        <div className="dlg-actions">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={pending} disabled={!file}>
            Read the file
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** "Upload tender" in the page header (design/screens/Tenders). */
export function UploadTenderButton({
  customers,
  actingAs,
  block,
}: {
  customers: Customers;
  actingAs: string | null;
  block?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  return (
    <>
      <Button variant="primary" size={block ? 'lg' : 'md'} block={block} onClick={() => setOpen(true)}>
        <Upload size={14} strokeWidth={2} aria-hidden="true" />
        Upload tender
      </Button>
      <UploadTenderDialog
        open={open}
        onClose={() => setOpen(false)}
        file={file}
        onFile={setFile}
        customers={customers}
        actingAs={actingAs}
      />
    </>
  );
}

/**
 * The drop zone under the list (design/screens/Tenders): a workbook dropped or chosen here opens the
 * upload form with it.
 */
export function TenderDrop({ customers, actingAs }: { customers: Customers; actingAs: string | null }) {
  const [file, setFile] = useState<File | null>(null);
  const [open, setOpen] = useState(false);
  const [over, setOver] = useState(false);
  const [rejected, setRejected] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const take = (list: FileList | null) => {
    const chosen = list?.[0];
    if (!chosen) return;
    if (!/\.xlsx$/i.test(chosen.name)) return setRejected(`${chosen.name} is not an .xlsx workbook.`);
    if (chosen.size > MAX_BYTES) return setRejected(`${chosen.name} is larger than 15 MB.`);
    setRejected(null);
    setFile(chosen);
    setOpen(true);
  };
  return (
    <section
      aria-label="Upload a tender workbook"
      className={over ? 'tnd-drop over' : 'tnd-drop'}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        take(e.dataTransfer.files);
      }}
    >
      <div className="tnd-drop-main">
        <IconTile>
          <Sheet size={16} strokeWidth={1.8} />
        </IconTile>
        <div className="stack" style={{ gap: 2 }}>
          <span className="tnd-drop-title">Drop a tender workbook here</span>
          <span className="meta">
            .xlsx in the customer&rsquo;s own layout. Hidden columns, merged cells and odd city spellings are
            fine. A tender that arrives by email starts from its message in the Inbox.
          </span>
          {rejected ? (
            <span className="ap-err" role="alert">
              {rejected}
            </span>
          ) : null}
        </div>
      </div>
      <Button onClick={() => input.current?.click()}>Choose file</Button>
      <input
        ref={input}
        type="file"
        accept={XLSX}
        hidden
        onChange={(e) => {
          take(e.target.files);
          e.target.value = '';
        }}
      />
      <UploadTenderDialog
        open={open}
        onClose={() => setOpen(false)}
        file={file}
        onFile={setFile}
        customers={customers}
        actingAs={actingAs}
      />
    </section>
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
    <form action={action} className="stack" style={{ gap: 20 }}>
      <input type="hidden" name="payload" value={payload} />
      {sheets.map((s, i) => {
        const choice = choices[i]!;
        const headers = s.top[choice.headerRow] ?? s.headers;
        const preview = s.top.length ? s.top.slice(choice.headerRow + 1, choice.headerRow + 11) : s.preview;
        const width = Math.max(headers.length, ...preview.map((r) => r.length));
        const columns = Array.from({ length: width }, (_, c) => headers[c] ?? '');
        return (
          <section key={s.name} aria-label={`Sheet ${s.name}`} className="stack" style={{ gap: 10 }}>
            <div className="tnd-sheet-bar">
              <label className="check">
                <input
                  type="checkbox"
                  checked={choice.include}
                  onChange={(e) => set(i, { include: e.target.checked })}
                />
                <strong className="tnd-sheet-name">{s.name}</strong>
                <span className="meta num">{s.rows} rows</span>
              </label>
              {s.top.length > 1 ? (
                <Select
                  aria-label={`Header row of ${s.name}`}
                  value={String(choice.headerRow)}
                  onChange={(e) => set(i, { headerRow: Number(e.target.value) })}
                  options={s.top.map((row, r) => ({
                    value: String(r),
                    label: `Header on row ${r + 1}: ${row.filter(Boolean).slice(0, 3).join(', ').slice(0, 40)}`,
                  }))}
                />
              ) : null}
              {Object.values(choice.fields).includes('mode') ? null : (
                <Select
                  aria-label={`Mode of ${s.name}`}
                  value={choice.defaultMode ?? ''}
                  placeholder="Mode of this sheet"
                  onChange={(e) => set(i, { defaultMode: (e.target.value || null) as Mode | null })}
                  options={MODE_OPTIONS}
                />
              )}
            </div>
            {s.notes ? <span className="meta">{s.notes}</span> : null}
            <div className="tbl-wrap panel" tabIndex={0}>
              <table className="tbl tnd-map">
                <caption className="sr-only">Columns of {s.name} and the first rows</caption>
                <thead>
                  <tr>
                    {columns.map((h, c) => {
                      const confidence = s.confidence[String(c)];
                      return (
                        <th key={c} scope="col">
                          <span className="tnd-map-head">
                            <span>{h || `Column ${c + 1}`}</span>
                            <Select
                              aria-label={`Column ${h || c + 1} of ${s.name} is`}
                              value={choice.fields[c] ?? ''}
                              onChange={(e) => set(i, { fields: { ...choice.fields, [c]: e.target.value } })}
                              options={FIELD_OPTIONS}
                            />
                            {confidence !== undefined && choice.fields[c] ? (
                              <span className="meta num">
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
      <fieldset className="tnd-margin">
        <legend className="h2">Margin</legend>
        <div className="tnd-fields">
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
      </fieldset>
      <div className="tnd-submit">
        <OperatorConfirm name={actingAs} />
        <Outcome state={state} />
        <Button type="submit" variant="primary" loading={pending}>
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
    <form action={action} className="stack" style={{ gap: 8 }}>
      <input type="hidden" name="payload" value={payload} />
      <OperatorConfirm name={actingAs} />
      <Outcome state={state} />
      <Button type="submit" variant="primary" size="lg" block loading={pending}>
        Price with these columns
      </Button>
    </form>
  );
}

/**
 * A lane's price, edited in place (02 §3.12 UI step 3): "Edit" beside a price, "Price by hand" on a gap
 * (design/screens/TenderDetail).
 */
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
      <span className="tnd-price">
        {text ? <span className="num">{text}</span> : null}
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setEditing(true)}
          aria-label={`${text ? 'Edit the price' : 'Price by hand'} of ${label}`}
        >
          {text ? 'Edit' : 'Price by hand'}
        </Button>
      </span>
    );
  return (
    <form action={action} className="tnd-price">
      <input type="hidden" name="tenderId" value={tenderId} />
      <input type="hidden" name="laneId" value={laneId} />
      <input type="hidden" name="band" value={band} />
      <Input
        name="price"
        inputMode="decimal"
        required
        autoFocus
        aria-label={`New price for ${label}`}
        className="tnd-price-input"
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
  actingAs,
  block,
}: {
  action: (prev: TenderActionState, fd: FormData) => Promise<TenderActionState>;
  tenderId: string;
  label: string;
  variant?: 'primary' | 'secondary';
  actingAs: string | null;
  block?: boolean;
}) {
  const [state, run, pending] = useActionState(action, initial);
  return (
    <form action={run} className="tnd-oneclick">
      <input type="hidden" name="tenderId" value={tenderId} />
      <OperatorConfirm name={actingAs} />
      <Button type="submit" variant={variant} size={block ? 'lg' : 'md'} loading={pending} block={block}>
        {label}
      </Button>
      <Outcome state={state} />
    </form>
  );
}

/** "Send 7 lanes to partners": the gaps partners can price, as rate requests (02 §3.12 step 5). */
export const SendGapsButton = (p: {
  tenderId: string;
  lanes: number;
  actingAs: string | null;
  block?: boolean;
}) => (
  <OneClick
    action={sendGapsAction}
    label={`Send ${p.lanes} ${p.lanes === 1 ? 'lane' : 'lanes'} to partners`}
    {...p}
  />
);

/** Drafts the cover email with the filled file for a manager's approval (02 §3.12 step 7). */
export const PrepareSubmissionButton = (p: {
  tenderId: string;
  actingAs: string | null;
  variant?: 'primary' | 'secondary';
  block?: boolean;
}) => <OneClick action={prepareSubmissionAction} label="Send to customer" {...p} />;

export const RetryButton = (p: { tenderId: string; actingAs: string | null }) => (
  <OneClick action={retryTenderAction} label="Try again" variant="primary" {...p} />
);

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
    <form action={run} className="cluster" style={{ gap: 6 }}>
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
