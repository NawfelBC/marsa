'use client';

import { Button, Dialog, FileDrop, Label, Textarea } from '@marsa/ui/legacy';
import { useActionState, useRef, useState, type CSSProperties } from 'react';
import {
  askSupplierAction,
  postAllAction,
  postCorrectedAction,
  uploadInvoiceAction,
  type InvoiceActionState,
} from './actions';

const initial: InvoiceActionState = { error: null };

function OperatorConfirm({ name }: { name: string }) {
  return (
    <label className="m-cluster" style={{ gap: 8, fontSize: 13, marginBottom: 12 }}>
      <input type="checkbox" name="operatorConfirmed" value="true" required />I am deciding as {name}
    </label>
  );
}

function Problem({ error }: { error: string | null }) {
  return error ? (
    <p className="m-field-error" role="alert">
      {error}
    </p>
  ) : null;
}

function Actions({ onCancel, submit, pending }: { onCancel: () => void; submit: string; pending: boolean }) {
  return (
    <div className="m-cluster" style={{ gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
      <Button variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
      <Button type="submit" variant="primary" loading={pending}>
        {submit}
      </Button>
    </div>
  );
}

/** "Post all": decides today's batch of clean invoices, after one confirmation. */
export function PostAllButton({
  count,
  total,
  accounting,
  actingAs,
}: {
  count: number;
  /** "AED 61,204". */
  total: string;
  accounting: string;
  actingAs: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(postAllAction, initial);
  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        Post all
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={`Post ${count} invoice${count === 1 ? '' : 's'} to ${accounting}?`}
        description={`${total} in total. Every check passed on each of them.`}
      >
        <form action={action}>
          <input type="hidden" name="count" value={count} />
          {actingAs ? <OperatorConfirm name={actingAs} /> : null}
          <Problem error={state.error} />
          <Actions onCancel={() => setOpen(false)} submit="Post all" pending={pending} />
        </form>
      </Dialog>
    </>
  );
}

/** "Post corrected total": posts the total code computed, with a note for the posting memo. */
export function PostCorrectedButton({
  invoiceId,
  from,
  to,
  actingAs,
  size = 'lg',
  style,
}: {
  invoiceId: string;
  /** "AED 5,478.50" → "AED 3,328.50". */
  from: string;
  to: string;
  actingAs: string | null;
  size?: 'lg' | 'md';
  style?: CSSProperties;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(postCorrectedAction, initial);
  const [note, setNote] = useState('Total did not match the lines');
  return (
    <>
      <Button variant="primary" size={size} style={style} onClick={() => setOpen(true)}>
        Post corrected total
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={`Post ${to} instead of ${from}?`}
        description="The bill is posted with the total of the lines and VAT. The note goes into the posting memo."
      >
        <form action={action}>
          <input type="hidden" name="invoiceId" value={invoiceId} />
          {actingAs ? <OperatorConfirm name={actingAs} /> : null}
          <Label label="Note" help={`Recorded as “Corrected from ${from} to ${to}: …”`}>
            <Textarea
              name="note"
              rows={2}
              maxLength={300}
              required
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Label>
          <Problem error={state.error} />
          <Actions onCancel={() => setOpen(false)} submit="Post corrected total" pending={pending} />
        </form>
      </Dialog>
    </>
  );
}

/** "Ask supplier to correct": declines paying it as it is and has the email drafted for approval. */
export function AskSupplierButton({
  invoiceId,
  supplier,
  actingAs,
  size = 'lg',
  block = false,
}: {
  invoiceId: string;
  supplier: string;
  actingAs: string | null;
  size?: 'lg' | 'md';
  block?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(askSupplierAction, initial);
  // One key per opening of the dialog: a double click drafts one email, asking again later drafts another.
  const key = useRef('');
  return (
    <>
      <Button
        variant="secondary"
        size={size}
        block={block}
        onClick={() => {
          key.current = crypto.randomUUID();
          setOpen(true);
        }}
      >
        Ask supplier to correct
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={`Ask ${supplier} to correct it?`}
        description="The invoice is not posted as it is. The Accounts Payable Officer drafts the email with what the checks found, and you approve it before it is sent."
      >
        <form
          action={(fd) => {
            fd.set('requestKey', key.current);
            action(fd);
          }}
        >
          <input type="hidden" name="invoiceId" value={invoiceId} />
          {actingAs ? <OperatorConfirm name={actingAs} /> : null}
          <Problem error={state.error} />
          <Actions onCancel={() => setOpen(false)} submit="Draft the email" pending={pending} />
        </form>
      </Dialog>
    </>
  );
}

/** Manual upload (02 §3.4 trigger): the file is read and checked like one that came by email. */
export function UploadInvoiceButton({ actingAs }: { actingAs: string | null }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(uploadInvoiceAction, initial);
  const [chosen, setChosen] = useState<File | null>(null);
  const [rejected, setRejected] = useState<string | null>(null);
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        Upload invoice
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Upload a supplier invoice"
        description="The Accounts Payable Officer reads it, checks it line by line and adds it here."
      >
        <form
          action={(fd) => {
            if (chosen) fd.set('file', chosen);
            action(fd);
          }}
        >
          {actingAs ? <OperatorConfirm name={actingAs} /> : null}
          <FileDrop
            label={chosen ? chosen.name : 'Drop the invoice here or choose a file'}
            hint="PDF or a scan (JPG, PNG, TIFF), up to 25 MB"
            accept="application/pdf,image/jpeg,image/png,image/tiff"
            onFiles={(files) => {
              setRejected(null);
              setChosen(files[0] ?? null);
            }}
            onReject={setRejected}
          />
          <Problem error={rejected ?? state.error} />
          <div className="m-cluster" style={{ gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={pending} disabled={!chosen}>
              Upload
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
