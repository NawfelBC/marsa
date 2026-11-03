'use client';

import { Button, Dialog, FileDrop, Label, Textarea, type ButtonSize, type ButtonVariant } from '@marsa/ui';
import { Mail } from 'lucide-react';
import { useActionState, useRef, useState } from 'react';
import { approveAction, type DecisionState } from '../approvals/actions';
import {
  askSupplierAction,
  postAllAction,
  postCorrectedAction,
  uploadInvoiceAction,
  type InvoiceActionState,
} from './actions';

const initial: InvoiceActionState = { error: null };

function OperatorConfirm({ actingAs }: { actingAs: string | null }) {
  return actingAs ? (
    <label className="check">
      <input type="checkbox" name="operatorConfirmed" value="true" required />I am deciding as {actingAs}
    </label>
  ) : null;
}

function Problem({ error }: { error: string | null | undefined }) {
  return error ? (
    <span className="ap-err" role="alert">
      {error}
    </span>
  ) : null;
}

function Actions({ onCancel, submit, pending }: { onCancel: () => void; submit: string; pending: boolean }) {
  return (
    <div className="dlg-actions">
      <Button variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
      <Button type="submit" variant="primary" loading={pending}>
        {submit}
      </Button>
    </div>
  );
}

/** "Approve batch": decides today's batch of clean invoices, after one confirmation. */
export function ApproveBatchButton({
  count,
  total,
  accounting,
  actingAs,
  size,
}: {
  count: number;
  /** "AED 61,204". */
  total: string;
  accounting: string;
  actingAs: string | null;
  size?: ButtonSize;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(postAllAction, initial);
  return (
    <>
      <Button variant="primary" size={size} onClick={() => setOpen(true)}>
        Approve batch
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={`Post ${count} invoice${count === 1 ? '' : 's'} to ${accounting}?`}
        description={`${total} in total. Every check passed on each of them.`}
      >
        <form action={action} className="stack" style={{ gap: 12 }}>
          <input type="hidden" name="count" value={count} />
          <OperatorConfirm actingAs={actingAs} />
          <Problem error={state.error} />
          <Actions onCancel={() => setOpen(false)} submit="Approve batch" pending={pending} />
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
  variant = 'secondary',
  size,
  className,
  label = 'Post corrected total',
}: {
  invoiceId: string;
  /** "AED 5,478.50" → "AED 3,328.50". */
  from: string;
  to: string;
  actingAs: string | null;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  /** Shorter on the phone's action bar ("Post corrected"). */
  label?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(postCorrectedAction, initial);
  const [note, setNote] = useState('Total did not match the lines');
  return (
    <>
      <Button variant={variant} size={size} className={className} onClick={() => setOpen(true)}>
        {label}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={`Post ${to} instead of ${from}?`}
        description="The bill is posted with the total of the lines and VAT. The note goes into the posting memo."
      >
        <form action={action} className="stack" style={{ gap: 12 }}>
          <input type="hidden" name="invoiceId" value={invoiceId} />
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
          <OperatorConfirm actingAs={actingAs} />
          <Problem error={state.error} />
          <Actions onCancel={() => setOpen(false)} submit="Post corrected total" pending={pending} />
        </form>
      </Dialog>
    </>
  );
}

/**
 * "Post anyway": approves the invoice's own posting as it is, the failed checks confirmed in the dialog
 * (02 §2.5.2 "Approve anyway?"). The decision is the approval's, as on the approval page.
 */
export function PostAnywayButton({
  approvalId,
  invoiceId,
  number,
  failed,
  actingAs,
  block,
}: {
  approvalId: string;
  invoiceId: string;
  number: string;
  /** What the checks found, as the dialog lists it. */
  failed: string[];
  actingAs: string | null;
  block?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState<DecisionState, FormData>(approveAction, { error: null });
  return (
    <>
      <Button variant="danger" block={block} onClick={() => setOpen(true)}>
        Post anyway
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={`Post ${number} as it is?`}
        description="It is posted with the amounts printed on it, although these checks failed:"
      >
        <form action={action} className="stack" style={{ gap: 12 }}>
          <ul className="dlg-list">
            {failed.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
          <input type="hidden" name="id" value={approvalId} />
          <input type="hidden" name="next" value={`/app/invoices/${invoiceId}?approved=1`} />
          <input type="hidden" name="checksConfirmed" value="true" />
          <OperatorConfirm actingAs={actingAs} />
          <Problem error={state.confirmChecks ?? state.error} />
          <Actions onCancel={() => setOpen(false)} submit="Post anyway" pending={pending} />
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
  size,
  className,
  icon = true,
}: {
  invoiceId: string;
  supplier: string;
  actingAs: string | null;
  size?: ButtonSize;
  className?: string;
  /** The mail icon (left out on the phone's action bar, where the label needs the room). */
  icon?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(askSupplierAction, initial);
  // One key per opening of the dialog: a double click drafts one email, asking again later drafts another.
  const key = useRef('');
  return (
    <>
      <Button
        variant="primary"
        size={size}
        className={className}
        onClick={() => {
          key.current = crypto.randomUUID();
          setOpen(true);
        }}
      >
        {icon ? <Mail size={15} strokeWidth={1.8} aria-hidden /> : null}
        Ask supplier to correct
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={`Ask ${supplier} to correct it?`}
        description="The invoice is not posted as it is. The Accounts Payable Officer drafts the email with what the checks found, and you approve it before it is sent."
      >
        <form
          className="stack"
          style={{ gap: 12 }}
          action={(fd) => {
            fd.set('requestKey', key.current);
            action(fd);
          }}
        >
          <input type="hidden" name="invoiceId" value={invoiceId} />
          <OperatorConfirm actingAs={actingAs} />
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
      <Button onClick={() => setOpen(true)}>Upload invoice</Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Upload a supplier invoice"
        description="The Accounts Payable Officer reads it, checks it line by line and adds it here."
      >
        <form
          className="stack"
          style={{ gap: 12 }}
          action={(fd) => {
            if (chosen) fd.set('file', chosen);
            action(fd);
          }}
        >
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
          <OperatorConfirm actingAs={actingAs} />
          <Problem error={rejected ?? state.error} />
          <div className="dlg-actions">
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
