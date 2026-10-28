'use client';

import type { MessageDraft } from '@marsa/core/approval-kinds';
import { Button, Card, Chip, Dialog, Input, Label, Stack, StickyActionBar, Textarea } from '@marsa/ui/legacy';
import { useActionState, useEffect, useRef, useState, type ReactNode } from 'react';
import { approveAction, markSentAction, rejectAction, retryAction, type DecisionState } from '../actions';
import { keepHyphenatedWords } from '../../../../lib/text';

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
  /** Rejecting needs the same authority as approving (B124); an incomplete draft can still be rejected. */
  rejectable: boolean;
  rejectBlockedReason: string | null;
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
  /** Open failed checks the user confirms with "Approve anyway?" (02 §2.5.2). */
  failedChecks: string[];
  /** A link approval: the shipments to choose from (02 §3.1 step 7, "pick one"). */
  linkChoices?: Array<{ id: string; label: string }>;
  /** A batch of invoices: any can be taken out before approving (02 §2.5.3); they wait for the next. */
  batch?: Array<{ id: string; label: string }>;
  /** The draft goes out signed by whoever approves it (general.signatureByUser). */
  signedByApprover?: boolean;
  /** Approving sends, posts or submits outside Marsa, so the decision asks once against misclicks. */
  sendsOut?: boolean;
  /** B102: approved, the email a person now sends from their own mailbox. */
  handSendMessage?: MessageDraft | null;
}

/** "mailto:" with the recipients, subject and body of an approved email (B102). */
export function mailtoHref(message: Extract<MessageDraft, { channel: 'email' }>): string {
  const params = [
    ...(message.cc.length ? [`cc=${encodeURIComponent(message.cc.map((r) => r.email).join(','))}`] : []),
    `subject=${encodeURIComponent(message.subject)}`,
    // RFC 6068: line breaks in a mailto body are CRLF.
    `body=${encodeURIComponent(message.body.replace(/\r?\n/g, '\r\n'))}`,
  ];
  return `mailto:${message.to.map((r) => encodeURIComponent(r.email)).join(',')}?${params.join('&')}`;
}

const LANGUAGE = { en: 'English', ar: 'Arabic' } as const;

/** What the "send" confirmation says goes out, and to whom. */
export function sendSummary(message: MessageDraft | null): string {
  if (!message) return 'Marsa carries it out as soon as you confirm.';
  if (message.channel === 'whatsapp')
    return `The WhatsApp message goes to ${message.to} as soon as you confirm.`;
  const to = message.to.map((r) => r.email).join(', ');
  const cc = message.cc.length ? ` (cc ${message.cc.map((r) => r.email).join(', ')})` : '';
  return `The email goes to ${to}${cc} as soon as you confirm.`;
}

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
  const [checking, setChecking] = useState(false);
  const [sending, setSending] = useState(false);
  const [kept, setKept] = useState<string[]>(props.batch?.map((i) => i.id) ?? []);
  const [chosen, setChosen] = useState<string | null>(
    typeof props.payload?.chosenShipmentId === 'string' ? props.payload.chosenShipmentId : null,
  );
  const [approveState, approve, approving] = useActionState<DecisionState, FormData>(approveAction, {
    error: null,
  });
  const [rejectState, reject, rejectingNow] = useActionState<DecisionState, FormData>(rejectAction, {
    error: null,
  });
  const [retryState, retry, retrying] = useActionState<DecisionState, FormData>(retryAction, { error: null });
  const [sentState, markSent, markingSent] = useActionState<DecisionState, FormData>(markSentAction, {
    error: null,
  });
  const [copiedText, setCopiedText] = useState(false);
  const hand = props.handSendMessage?.channel === 'email' ? props.handSendMessage : null;
  const approveForm = useRef<HTMLFormElement>(null);
  const confirmed = useRef<HTMLInputElement>(null);
  const checksConfirmed = useRef<HTMLInputElement>(null);
  // The server asks too (the checks may have changed since the page loaded): its answer opens the
  // dialog until the user closes it.
  const serverAsks = approveState.confirmChecks ?? null;
  const [answered, setAnswered] = useState<DecisionState | null>(null);
  const checksOpen = checking || (serverAsks !== null && answered !== approveState);
  const closeChecks = () => {
    setChecking(false);
    setAnswered(approveState);
  };
  // Ids only on the desktop layout (keyboard shortcuts): both layouts are in the DOM at once.
  const idOf = (name: string) => (props.variant === 'desktop' ? name : undefined);

  const changed =
    message !== null &&
    (body !== message.body || (message.channel === 'email' && subject !== message.subject));
  const linkChanged = props.linkChoices !== undefined && chosen !== (props.payload?.chosenShipmentId ?? null);
  const batchChanged = props.batch !== undefined && kept.length !== props.batch.length;
  const editedPayload =
    (changed || linkChanged || batchChanged) && props.payload
      ? JSON.stringify({
          ...(changed && message
            ? editMessage(
                props.payload,
                message.channel === 'email' ? { ...message, subject, body } : { ...message, body },
              )
            : props.payload),
          ...(props.linkChoices ? { chosenShipmentId: chosen } : {}),
          // In the batch's own order, whatever order the boxes were ticked in.
          ...(batchChanged
            ? { invoiceIds: props.batch!.map((i) => i.id).filter((id) => kept.includes(id)) }
            : {}),
        })
      : '';
  const needsChoice = props.linkChoices !== undefined && chosen === null;
  const emptyBatch = props.batch !== undefined && kept.length === 0;
  const pending = props.status === 'pending';
  const copyMode = props.crewMode === 'draft_only';
  const label = copyMode
    ? 'Copy text'
    : changed
      ? props.primaryLabel.replace(/^Approve/, 'Approve edited')
      : batchChanged
        ? `${props.primaryLabel} ${kept.length} of ${props.batch!.length}`
        : props.primaryLabel;

  const onPrimary = async () => {
    if (copyMode && message) {
      try {
        await navigator.clipboard.writeText(message.channel === 'email' ? `${subject}\n\n${body}` : body);
      } catch {
        // Copying can be refused by the browser; the decision is still recorded as copied.
      }
    }
    proceed(false);
  };

  // Failed checks first ("Approve anyway?"), then the operator's confirmation, then the decision. A
  // decision that acts outside Marsa asks once, against misclicks: by itself when no dialog above asked.
  const proceed = (checksDone: boolean) => {
    if (!checksDone && props.failedChecks.length > 0 && checksConfirmed.current?.value !== 'true') {
      setChecking(true);
      return;
    }
    if (props.actingAs && confirmed.current?.value !== 'true') {
      setConfirming(true);
      return;
    }
    if (!checksDone && !props.actingAs && !copyMode && props.sendsOut) {
      setSending(true);
      return;
    }
    approveForm.current?.requestSubmit();
  };

  const decision = pending ? (
    <>
      {props.variant === 'desktop' ? props.extraActions : null}
      {message ? (
        <Button
          id={idOf('approval-edit')}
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
          id={idOf('approval-reject')}
          variant="ghost"
          size="lg"
          aria-keyshortcuts="r"
          onClick={() => setRejecting(true)}
          disabled={!props.rejectable}
          disabledReason={props.rejectBlockedReason ?? undefined}
        >
          Reject
        </Button>
      ) : null}
      <Button
        id={idOf('approval-approve')}
        variant="primary"
        size="lg"
        aria-keyshortcuts="a"
        loading={approving}
        disabled={!props.decidable || needsChoice || emptyBatch}
        disabledReason={
          props.blockedReason ??
          (needsChoice
            ? 'Pick the shipment this email belongs to.'
            : emptyBatch
              ? 'Keep at least one invoice, or reject the batch.'
              : undefined)
        }
        onClick={onPrimary}
      >
        {label}
      </Button>
    </>
  ) : props.status === 'failed' ? (
    <form action={retry} className="m-cluster" style={{ gap: 8 }}>
      <input type="hidden" name="id" value={props.id} />
      <input type="hidden" name="checksConfirmed" value={retryState.confirmChecks ? 'true' : 'false'} />
      {props.actingAs ? <OperatorConfirm name={props.actingAs} verb="sending" /> : null}
      <Button type="submit" variant="primary" size="lg" loading={retrying}>
        {retryState.confirmChecks ? 'Retry anyway' : 'Retry'}
      </Button>
    </form>
  ) : hand ? (
    <form action={markSent} className="m-cluster" style={{ gap: 8 }} aria-label="Send it from your mailbox">
      <input type="hidden" name="id" value={props.id} />
      <Chip tone="info" dot>
        Ready to send from your mailbox
      </Chip>
      {props.actingAs ? <OperatorConfirm name={props.actingAs} verb="sending" /> : null}
      <Button
        type="button"
        variant="secondary"
        size="lg"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(`${hand.subject}\n\n${hand.body}`);
            setCopiedText(true);
          } catch {
            // The browser refused: the text is on the page to select by hand.
          }
        }}
      >
        {copiedText ? 'Copied' : 'Copy text'}
      </Button>
      <Button href={mailtoHref(hand)} variant="secondary" size="lg">
        Open in email app
      </Button>
      <Button type="submit" variant="primary" size="lg" loading={markingSent}>
        Mark as sent
      </Button>
      {hand.attachments.length > 0 ? (
        <span style={{ fontSize: 13, color: 'var(--text-2)', flexBasis: '100%' }}>
          Attach before sending: {hand.attachments.map((a) => a.filename).join(', ')} (an email app link
          cannot carry files).
        </span>
      ) : null}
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

  const errors = [
    approveState.error,
    rejectState.error,
    retryState.error,
    retryState.confirmChecks,
    sentState.error,
  ].filter(Boolean);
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

  const picker = props.linkChoices ? (
    <Card as="section" aria-label="Which shipment">
      <fieldset className="m-stack" style={{ gap: 8, border: 0, padding: 0, margin: 0 }}>
        <legend className="m-h3" style={{ marginBottom: 6 }}>
          Which shipment is this email about?
        </legend>
        {props.linkChoices.map((c) => (
          <label key={c.id} className="m-cluster" style={{ gap: 8 }}>
            <input
              type="radio"
              name={`link-${props.variant}`}
              value={c.id}
              checked={chosen === c.id}
              disabled={!pending || !props.decidable}
              onChange={() => setChosen(c.id)}
            />
            <span className="m-mono">{c.label}</span>
          </label>
        ))}
      </fieldset>
    </Card>
  ) : null;

  const batchPicker =
    props.batch && pending ? (
      <Card as="section" aria-label="In this batch">
        <fieldset className="m-stack" style={{ gap: 8, border: 0, padding: 0, margin: 0 }}>
          <legend className="m-h3" style={{ marginBottom: 6 }}>
            In this batch
          </legend>
          <span className="m-desc">Untick an invoice to leave it for the next batch.</span>
          {props.batch.map((i) => (
            <label key={i.id} className="m-cluster" style={{ gap: 8 }}>
              <input
                type="checkbox"
                checked={kept.includes(i.id)}
                disabled={!props.decidable}
                onChange={(e) =>
                  setKept((k) => (e.target.checked ? [...k, i.id] : k.filter((id) => id !== i.id)))
                }
              />
              <span>{i.label}</span>
            </label>
          ))}
        </fieldset>
      </Card>
    ) : null;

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
            {keepHyphenatedWords(body)}
          </p>
        )}
        {message.attachments.length > 0 ? (
          <span className="m-meta">
            Attached:{' '}
            {message.attachments.map((a, i) => (
              <span key={a.fileId}>
                {i > 0 ? ', ' : ''}
                <a href={`/api/files/${a.fileId}`} target="_blank" rel="noreferrer">
                  {a.filename}
                </a>
              </span>
            ))}
          </span>
        ) : null}
        {changed && !editing ? (
          <span className="m-desc">Edited · your changes are sent and remembered.</span>
        ) : null}
        {props.signedByApprover && pending ? (
          <span className="m-desc">Signed with your name when you approve.</span>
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
        <input ref={checksConfirmed} type="hidden" name="checksConfirmed" value="false" />
      </form>
      <Dialog
        open={checksOpen}
        onClose={closeChecks}
        title="Approve anyway?"
        description={serverAsks ?? `${props.failedChecks.join('; ')}.`}
        actions={
          <>
            <Button variant="ghost" onClick={closeChecks}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                if (checksConfirmed.current) checksConfirmed.current.value = 'true';
                closeChecks();
                proceed(true);
              }}
            >
              Approve anyway
            </Button>
          </>
        }
      />
      <Dialog
        open={sending}
        onClose={() => setSending(false)}
        title={`${label}?`}
        description={sendSummary(message)}
        actions={
          <>
            <Button variant="ghost" onClick={() => setSending(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setSending(false);
                approveForm.current?.requestSubmit();
              }}
            >
              {label}
            </Button>
          </>
        }
      />
      <Dialog
        open={rejecting}
        onClose={() => setRejecting(false)}
        title="Reject this draft"
        description="The reason helps the crew member learn."
      >
        <form action={reject}>
          <input type="hidden" name="id" value={props.id} />
          <input type="hidden" name="next" value={props.nextHref} />
          {props.actingAs ? <OperatorConfirm name={props.actingAs} verb="deciding" /> : null}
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
        {picker}
        {batchPicker}
        {draft}
        {pending ? (
          <div className="m-cluster" style={{ gap: 8 }}>
            <Button
              variant="ghost"
              onClick={() => setRejecting(true)}
              disabled={!props.rejectable}
              disabledReason={props.rejectBlockedReason ?? undefined}
            >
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
          {picker}
          {batchPicker}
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

/** An operator acting as a user ticks this before a decision or a send is accepted (07 §4.8). */
function OperatorConfirm({ name, verb }: { name: string; verb: 'deciding' | 'sending' }) {
  return (
    <label className="m-cluster" style={{ gap: 8, fontSize: 13 }}>
      <input type="checkbox" name="operatorConfirmed" value="true" required />I am {verb} as {name}
    </label>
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

/** The open approval's row stays in sight inside the queue's own scroll, however far down it sits. */
export function QueueScroll() {
  useEffect(() => {
    const list = document.getElementById('approval-queue-list');
    const row = list?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!list || !row) return;
    // Only the part of the pane on screen counts: something above it can push its bottom off.
    const box = list.getBoundingClientRect();
    const shown = Math.max(0, Math.min(box.bottom, window.innerHeight) - box.top);
    const above = row.offsetTop < list.scrollTop;
    const below = row.offsetTop + row.offsetHeight > list.scrollTop + shown;
    if (above || below) list.scrollTop = row.offsetTop - shown / 3;
  }, []);
  return null;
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
