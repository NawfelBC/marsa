'use client';

import { Button, ConfirmButton, FileDrop, Input, Label, Select, useToast } from '@marsa/ui';
import { useActionState, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  addMailboxAction,
  setMailboxActiveAction,
  startBackfillAction,
  type ImportState,
  type MailboxFormState,
} from './actions';

const PURPOSES = [
  { value: 'quotes', label: 'Quotes (quote requests)' },
  { value: 'operations', label: 'Operations (shipments, documents)' },
  { value: 'accounts', label: 'Accounts (supplier invoices)' },
  { value: 'general', label: 'General' },
];

const initial: MailboxFormState = { ok: false, message: null };

function useResultToast(state: MailboxFormState) {
  const { toast } = useToast();
  useEffect(() => {
    if (state.message) toast({ tone: state.ok ? 'ok' : 'crit', title: state.message });
  }, [state, toast]);
}

export function AddMailboxForm() {
  const [formKey, setFormKey] = useState(0);
  const [state, action, pending] = useActionState(async (previous: MailboxFormState, formData: FormData) => {
    const result = await addMailboxAction(previous, formData);
    if (result.ok) setFormKey((k) => k + 1);
    return result;
  }, initial);
  useResultToast(state);
  const errors = state.fieldErrors ?? {};
  return (
    <form key={formKey} action={action} className="set-inset" aria-label="Add a mailbox" noValidate>
      <div className="set-inset-fields">
        <Label label="Mailbox address" error={errors.address}>
          <Input
            name="address"
            type="email"
            autoComplete="off"
            placeholder="quotes@yourcompany.ae"
            required
          />
        </Label>
        <Label label="What it is for" error={errors.purpose} help="Helps the crew sort what arrives">
          <Select name="purpose" options={PURPOSES} defaultValue="operations" />
        </Label>
      </div>
      <div className="set-row-actions">
        <Button type="submit" variant="secondary" loading={pending}>
          Add mailbox
        </Button>
      </div>
    </form>
  );
}

export function MailboxToggle({ id, active, address }: { id: string; active: boolean; address: string }) {
  const [state, action, pending] = useActionState(setMailboxActiveAction, initial);
  useResultToast(state);
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="active" value={active ? 'false' : 'true'} />
      {active ? (
        <ConfirmButton
          size="sm"
          variant="ghost"
          loading={pending}
          aria-label={`Pause ${address}`}
          title={`Pause ${address}?`}
          description="Marsa stops reading new emails here until you resume it. Emails already read stay."
        >
          Pause
        </ConfirmButton>
      ) : (
        <Button type="submit" size="sm" variant="ghost" loading={pending} aria-label={`Resume ${address}`}>
          Resume
        </Button>
      )}
    </form>
  );
}

/**
 * "Import past emails" (M14): the export goes up with fetch to the upload route (up to 100 MB, beyond what a
 * Server Action takes); the import then runs in the background and its progress shows in the list below.
 */
export function ImportUpload({ actingAs, tenantId }: { actingAs: string | null; tenantId?: string }) {
  const router = useRouter();
  const [chosen, setChosen] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  return (
    <form
      className="imp-upload"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!chosen) return setError('Choose an export file (.zip or .mbox).');
        const data = new FormData(event.currentTarget);
        data.set('file', chosen);
        setBusy(true);
        setError(null);
        setDone(null);
        try {
          const res = await fetch('/api/files/imports', { method: 'POST', body: data });
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          if (!res.ok) setError(body.error ?? 'The upload failed. Try again.');
          else {
            setDone('Uploaded. Marsa is reading the emails: progress shows below.');
            setChosen(null);
            router.refresh();
          }
        } catch {
          setError('The upload failed. Check the connection and try again.');
        } finally {
          setBusy(false);
        }
      }}
    >
      {tenantId ? <input type="hidden" name="tenantId" value={tenantId} /> : null}
      <FileDrop
        label={chosen ? chosen.name : 'Drop the export here or choose a file'}
        hint=".zip of .eml files (subfolders are fine) or .mbox · up to 100 MB · .msg files are not read"
        accept=".zip,.mbox,application/zip"
        maxBytes={100 * 1024 * 1024}
        disabled={busy || actingAs !== null}
        onFiles={(files) => {
          setError(null);
          setDone(null);
          setChosen(files[0] ?? null);
        }}
        onReject={setError}
      />
      <Button
        type="submit"
        size="sm"
        loading={busy}
        disabled={actingAs !== null || !chosen}
        disabledReason={
          actingAs !== null
            ? "Upload as the company's owner or a sales manager."
            : 'Choose an export file first.'
        }
      >
        Import past emails
      </Button>
      {error ? (
        <p className="err" role="alert">
          {error}
        </p>
      ) : null}
      {done ? (
        <p className="meta" role="status">
          {done}
        </p>
      ) : null}
    </form>
  );
}

/** "Read the last N days" of one connected mailbox. */
export function BackfillButton({
  mailboxId,
  days,
  actingAs,
}: {
  mailboxId: string;
  days: number;
  actingAs: string | null;
}) {
  const [state, action, pending] = useActionState<ImportState, FormData>(startBackfillAction, {
    error: null,
  });
  return (
    <form action={action} className="imp-backfill">
      <input type="hidden" name="mailboxId" value={mailboxId} />
      {actingAs ? (
        <label className="check">
          <input type="checkbox" name="operatorConfirmed" value="true" required />
          <span>I am acting as {actingAs}</span>
        </label>
      ) : null}
      <Button type="submit" size="sm" variant="secondary" loading={pending}>
        Read the last {days} days
      </Button>
      {state.error ? (
        <span className="err" role="alert">
          {state.error}
        </span>
      ) : state.done ? (
        <span className="meta" role="status">
          {state.done}
        </span>
      ) : null}
    </form>
  );
}
