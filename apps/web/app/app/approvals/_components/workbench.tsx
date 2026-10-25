'use client';

import type { MessageDraft } from '@marsa/core/approval-kinds';
import { Button, Card, Chip, Dialog, Input, Label, Stack, StickyActionBar, Textarea } from '@marsa/ui';
import { useActionState, useEffect, useRef, useState, type ReactNode } from 'react';
import { approveAction, rejectAction, retryAction, type DecisionState } from '../actions';

// The decision area of one approval (02 §2.5.3): approve, edit then approve, reject with a reason, and
// what happened after (sending, sent, failed with Retry). The server re-checks everything; this only
// shapes the request and keeps double clicks from sending two.

const REASONS = [
  { key: 'wrong_price', label: 'Wrong price' },
  { key: 'wrong_party', label: 'Wrong customer/shipment' },
  { key: 'not_needed', label: 'Not needed' },
  { key: 'handle_myself', label: 'Will handle myself' },
  { key: 'other', label: 'Other' },
] as const;

export interface WorkbenchProps {
  id: string;
  status: string;
  title: string;
  crewLabel: string;
  context: ReactNode;
  primaryLabel: string;
  decidable: boolean;
  blockedReason: string | null;
  crewMode: 'off' | 'draft_only' | 'normal' | null;
  message: MessageDraft | null;
  fromAddress: string | null;
  payload: Record<string, unknown> | null;
  /** Where to go after deciding (the next approval in the queue). */
  nextHref: string;
  /** Set while an operator acts as this user: every decision needs a confirmation (07 §4.8). */
  actingAs: string | null;
  statusText: string | null;
  executionError: string | null;
  variant: 'desktop' | 'mobile';
  /** Desktop: fields and breakdown above the draft, extra cards below it, and the right column. */
  main?: ReactNode;
  afterDraft?: ReactNode;
  aside?: ReactNode;
  /** Phone: everything between the header and the draft, then after it (02 §2.5.2 mobile order). */
  mobileBefore?: ReactNode;
  mobileAfter?: ReactNode;
  headerChips?: ReactNode;
  /** Secondary actions before the decision buttons ("Ask customer"). */
  extraActions?: ReactNode;
  /** A warning for the decider (the customer wrote again since the draft). */
  notice?: string | null;
  /** Phone: secondary actions under the draft (the sticky bar keeps Edit and Approve only). */
  mobileExtraActions?: ReactNode;
}

const LANGUAGE = { en: 'English', ar: 'Arabic' } as const;

export function ApprovalWorkbench(props: WorkbenchProps) {
  const { message } = props;
  const [editing, setEditing] = useState(false);
  const [subject, setSubject] = useState(message?.channel === 'email' ? message.subject : '');
  const [body, setBody] = useState(message?.body ?? '');
  const [rejecting, setRejecting] = useState(false);
  // Controlled: React resets a form after its action, and a refused reject must keep what was chosen.
  const [reason, setReason] = useState<string>(REASONS[0].key);
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [approveState, approve, approving] = useActionState<DecisionState, FormData>(approveAction, {
    error: null,
  });
  const [rejectState, reject, rejectingNow] = useActionState<DecisionState, FormData>(rejectAction, {
    error: null,
  });
  const [retryState, retry, retrying] = useActionState<DecisionState, FormData>(retryAction, { error: null });
  const approveForm = useRef<HTMLFormElement>(null);
  const confirmed = useRef<HTMLInputElement>(null);

  const changed =
    message !== null &&
    (body !== message.body || (message.channel === 'email' && subject !== message.subject));
  const editedPayload =
    changed && props.payload
      ? JSON.stringify(
          editMessage(
            props.payload,
            message.channel === 'email' ? { ...message, subject, body } : { ...message, body },
          ),
        )
      : '';
  const pending = props.status === 'pending';
  const copyMode = props.crewMode === 'draft_only';
  const label = copyMode
    ? 'Copy text'
    : changed
      ? props.primaryLabel.replace(/^Approve/, 'Approve edited')
      : props.primaryLabel;

  const onPrimary = async () => {
    if (copyMode && message) {
      try {
        await navigator.clipboard.writeText(message.channel === 'email' ? `${subject}\n\n${body}` : body);
      } catch {
        // Copying can be refused by the browser; the decision is still recorded as copied.
      }
    }
    if (props.actingAs) {
      setConfirming(true);
      return;
    }
    approveForm.current?.requestSubmit();
  };

  const decision = pending ? (
    <>
      {props.variant === 'desktop' ? props.extraActions : null}
      {message ? (
        <Button
          id="approval-edit"
          variant={props.variant === 'mobile' ? 'secondary' : 'secondary'}
          size="lg"
          aria-keyshortcuts="e"
          aria-pressed={editing}
          onClick={() => setEditing((e) => !e)}
          disabled={!props.decidable}
          disabledReason={props.blockedReason ?? undefined}
        >
          {editing ? 'Done editing' : props.variant === 'mobile' ? 'Edit' : 'Edit draft'}
        </Button>
      ) : null}
      {props.variant === 'desktop' ? (
        <Button
          id="approval-reject"
          variant="ghost"
          size="lg"
          aria-keyshortcuts="r"
          onClick={() => setRejecting(true)}
        >
          Reject
        </Button>
      ) : null}
      <Button
        id="approval-approve"
        variant="primary"
        size="lg"
        aria-keyshortcuts="a"
        loading={approving}
        disabled={!props.decidable}
        disabledReason={props.blockedReason ?? undefined}
        onClick={onPrimary}
      >
        {label}
      </Button>
    </>
  ) : props.status === 'failed' ? (
    <form action={retry}>
      <input type="hidden" name="id" value={props.id} />
      <Button type="submit" variant="primary" size="lg" loading={retrying}>
        Retry
      </Button>
    </form>
  ) : props.statusText ? (
    <Chip
      tone={
        props.status === 'executed' || props.status === 'copied'
          ? 'ok'
          : props.status === 'rejected'
            ? 'muted'
            : 'info'
      }
      dot
    >
      {props.statusText}
    </Chip>
  ) : null;

  const errors = [approveState.error, rejectState.error, retryState.error].filter(Boolean);
  const header = (
    <Card glow className="m-pad" as="section" aria-label={props.title}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 14,
          justifyContent: 'space-between',
          alignItems: 'flex-start',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
          <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text-2)' }}>{props.crewLabel}</span>
          <h2 className="m-h2" style={{ margin: 0, fontSize: props.variant === 'mobile' ? 22 : 26 }}>
            {props.title}
          </h2>
          <span style={{ fontSize: 13.5, color: 'var(--text-2)' }}>{props.context}</span>
          {props.headerChips ? (
            <div className="m-cluster" style={{ gap: 8, marginTop: 4 }}>
              {props.headerChips}
            </div>
          ) : null}
        </div>
        {props.variant === 'desktop' ? (
          <div className="m-cluster" style={{ gap: 8 }}>
            {decision}
          </div>
        ) : null}
      </div>
      {props.variant === 'mobile' && !pending ? <div style={{ marginTop: 12 }}>{decision}</div> : null}
      {props.notice ? (
        <p role="status" style={{ marginTop: 10 }}>
          <Chip tone="warn" dot>
            {props.notice}
          </Chip>
        </p>
      ) : null}
      {props.executionError ? (
        <p className="m-field-error" role="alert" style={{ marginTop: 10 }}>
          Could not send: {props.executionError}
        </p>
      ) : null}
      {errors.map((e) => (
        <p key={e} className="m-field-error" role="alert" style={{ marginTop: 10 }}>
          {e}
        </p>
      ))}
    </Card>
  );

  const draft = message ? (
    <Card as="section" aria-label="Draft">
      <Stack gap={10}>
        <div className="m-head">
          <h3 className="m-h3">{message.channel === 'whatsapp' ? 'Draft message' : 'Draft reply'}</h3>
          <Chip tone="muted">
            {LANGUAGE[message.language]}
            {message.channel === 'email' && props.fromAddress ? ` · sends from ${props.fromAddress}` : ''}
            {message.channel === 'whatsapp' ? ` · WhatsApp to ${message.to}` : ''}
          </Chip>
        </div>
        {message.channel === 'email' ? (
          <span className="m-meta">
            To {message.to.map((r) => (r.name ? `${r.name} <${r.email}>` : r.email)).join(', ')}
          </span>
        ) : null}
        {editing ? (
          <Stack gap={10}>
            {message.channel === 'email' ? (
              <Label label="Subject">
                <Input value={subject} onChange={(e) => setSubject(e.target.value)} />
              </Label>
            ) : null}
            <Label label="Message">
              <Textarea value={body} rows={14} onChange={(e) => setBody(e.target.value)} />
            </Label>
            {approveState.fieldErrors?.map((f) => (
              <p key={f.path} className="m-field-error" role="alert">
                {f.message}
              </p>
            ))}
          </Stack>
        ) : (
          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.7, whiteSpace: 'pre-line' }} dir="auto">
            {body}
          </p>
        )}
        {changed && !editing ? (
          <span className="m-desc">Edited · your changes are sent and remembered.</span>
        ) : null}
      </Stack>
    </Card>
  ) : null;

  const forms = (
    <>
      <form ref={approveForm} action={approve} hidden>
        <input type="hidden" name="id" value={props.id} />
        <input type="hidden" name="next" value={props.nextHref} />
        <input type="hidden" name="editedPayload" value={editedPayload} />
        <input ref={confirmed} type="hidden" name="operatorConfirmed" value="false" />
      </form>
      <Dialog
        open={rejecting}
        onClose={() => setRejecting(false)}
        title="Reject this draft"
        description="The reason helps the crew member learn."
      >
        <form action={reject}>
          <input type="hidden" name="id" value={props.id} />
          <input type="hidden" name="next" value={props.nextHref} />
          <input type="hidden" name="operatorConfirmed" value={props.actingAs ? 'true' : 'false'} />
          <fieldset className="m-stack" style={{ gap: 8, border: 0, padding: 0, margin: '0 0 12px' }}>
            <legend className="m-sr">Reason</legend>
            {REASONS.map((r) => (
              <label key={r.key} className="m-cluster" style={{ gap: 8 }}>
                <input
                  type="radio"
                  name="reason"
                  value={r.key}
                  checked={reason === r.key}
                  onChange={() => setReason(r.key)}
                />
                {r.label}
              </label>
            ))}
          </fieldset>
          <Label label="Note" help="Needed for “Other”">
            <Textarea
              name="note"
              rows={3}
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Label>
          {rejectState.error ? (
            <p className="m-field-error" role="alert">
              {rejectState.error}
            </p>
          ) : null}
          <div className="m-cluster" style={{ gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
            <Button variant="ghost" onClick={() => setRejecting(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={rejectingNow}>
              Reject
            </Button>
          </div>
        </form>
      </Dialog>
      <Dialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title={`You are about to decide as ${props.actingAs ?? ''}`}
        description="You are viewing this tenant as an operator. The decision is recorded as yours, on their behalf."
        actions={
          <>
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                if (confirmed.current) confirmed.current.value = 'true';
                setConfirming(false);
                approveForm.current?.requestSubmit();
              }}
            >
              {label} as {props.actingAs}
            </Button>
          </>
        }
      />
    </>
  );

  if (props.variant === 'mobile') {
    return (
      <>
        {header}
        {props.mobileBefore}
        {draft}
        {pending ? (
          <div className="m-cluster" style={{ gap: 8 }}>
            <Button variant="ghost" onClick={() => setRejecting(true)}>
              Reject
            </Button>
            {props.mobileExtraActions}
          </div>
        ) : null}
        {props.mobileAfter}
        {pending ? <StickyActionBar label="Decision">{decision}</StickyActionBar> : null}
        {forms}
      </>
    );
  }
  return (
    <section
      aria-label={`${props.title} detail`}
      style={{ flex: '999 1 560px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}
    >
      {header}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
        <div style={{ flex: '3 1 420px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          {props.main}
          {draft}
          {props.afterDraft}
        </div>
        {props.aside ? (
          <aside
            aria-label="Source and checks"
            style={{ flex: '2 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}
          >
            {props.aside}
          </aside>
        ) : null}
      </div>
      {forms}
    </section>
  );
}

/** The payload with its (first) message replaced by the edited one. */
function editMessage(payload: Record<string, unknown>, message: MessageDraft): Record<string, unknown> {
  if ('message' in payload) return { ...payload, message };
  if (Array.isArray(payload.requests) && payload.requests.length > 0) {
    const [first, ...rest] = payload.requests as Array<Record<string, unknown>>;
    return { ...payload, requests: [{ ...first, message }, ...rest] };
  }
  return payload;
}

/** Desktop keyboard (02 §2.5.1): j/k move, a approve, e edit, r reject, / focuses the filter. */
export function ApprovalKeys({ prevHref, nextHref }: { prevHref: string | null; nextHref: string | null }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)))
        return;
      if (document.querySelector('dialog[open]')) return;
      const click = (id: string) => (document.getElementById(id) as HTMLElement | null)?.click();
      switch (event.key) {
        case 'j':
          if (nextHref) window.location.assign(nextHref);
          break;
        case 'k':
          if (prevHref) window.location.assign(prevHref);
          break;
        case 'a':
          click('approval-approve');
          break;
        case 'e':
          click('approval-edit');
          break;
        case 'r':
          click('approval-reject');
          break;
        case '/':
          event.preventDefault();
          document.querySelector<HTMLElement>('#approval-filter a')?.focus();
          break;
        default:
          return;
      }
    };
    window.addEventListener('keydown', onKey);
    document.body.dataset.approvalKeys = 'ready';
    return () => {
      window.removeEventListener('keydown', onKey);
      delete document.body.dataset.approvalKeys;
    };
  }, [prevHref, nextHref]);
  return null;
}
