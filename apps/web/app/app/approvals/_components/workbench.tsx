'use client';

import type { MessageDraft } from '@marsa/core/approval-kinds';
import {
  Badge,
  Button,
  Dialog,
  Input,
  Kbd,
  Label,
  Notice,
  StatusDot,
  StickyActionBar,
  Textarea,
} from '@marsa/ui';
import { History, Mail, MessageCircle } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useActionState, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  approveAction,
  askPartnersAction,
  markSentAction,
  rejectAction,
  retryAction,
  type AskPartnersState,
  type DecisionState,
} from '../actions';
import { keepHyphenatedWords } from '../../../../lib/text';
import { keepListScroll } from '../../_components/list-scroll';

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
/** A quote priced from rate memory can also be turned down because the remembered rate is wrong (M14). */
const MEMORY_REASON = { key: 'wrong_rate', label: 'Wrong rate (dismiss it from rate memory)' } as const;

export interface WorkbenchProps {
  id: string;
  status: string;
  title: string;
  /** "Drafted by Pricing Officer · 4 min ago". */
  crewLabel: string;
  /** The phone's shorter context line ("Al Majid Trading · received 09:41"). */
  contextShort?: ReactNode;
  /** The kind's word in the header badge ("Quote", "Chase"). */
  kindLabel: string;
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
  /** Desktop: the facts strip under the header, then the main column, extra cards below the draft, and the right column. */
  facts?: ReactNode;
  main?: ReactNode;
  /**
   * The draft is already shown inside `main` (the quote's evidence board, FEATURES-WOW §8): the editable
   * draft appears only while editing or after changes.
   */
  draftInMain?: boolean;
  afterDraft?: ReactNode;
  aside?: ReactNode;
  /** Phone: everything between the header and the draft, then after it (02 §2.5.2 mobile order). */
  mobileBefore?: ReactNode;
  mobileAfter?: ReactNode;
  /** Phone: the folded checks row, in one card with the folded draft (design/screens/PhoneApproval). */
  mobileChecks?: ReactNode;
  /** Phone: below that card (the original request). */
  mobileAfterDraft?: ReactNode;
  /** Secondary actions before the decision buttons ("Ask customer"). */
  extraActions?: ReactNode;
  /** A warning for the decider (the customer wrote again since the draft). */
  notice?: string | null;
  /**
   * M14: a quote priced from rate memory. Approving needs "I confirm this rate" (the server refuses it
   * otherwise); "Ask partners for fresh rates" keeps the draft and asks the Procurement Officer.
   */
  rateMemory?: { banner: string; quoteId: string } | null;
  /** Phone: secondary actions under the draft (the sticky bar keeps Edit and Approve only). */
  mobileExtraActions?: ReactNode;
  /**
   * A batch of rate requests (M15, B251): one email per supplier with why they were picked. Each can be
   * left out or edited; approving sends the ones kept.
   */
  rateBatch?: Array<{
    partnerId: string;
    name: string;
    /** The leg they are asked for, when the job has several (B260). */
    legLabel?: string | null;
    reason: string | null;
    to: string;
    /** Who at the supplier gets it and why (B271): "Rashid Al Marri · Sea LCL · Main leg · Jebel Ali · priority 1". */
    contact?: { who: string; reason: string; flag: string | null } | null;
    subject: string;
    body: string;
  }>;
  /** Suppliers no contact fitted (B271): not in the batch until a person picks one on the quote. */
  rateBatchNeedsPick?: Array<{ name: string; legLabel: string | null }>;
  /** Next to the batch: "Add a supplier" (its own form, queued; the page refreshes). */
  rateBatchAdd?: ReactNode;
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
  const [suppliersKept, setSuppliersKept] = useState<string[]>(
    props.rateBatch?.map((r) => r.partnerId) ?? [],
  );
  const [supplierEdits, setSupplierEdits] = useState<Record<string, { subject: string; body: string }>>({});
  const [editingSupplier, setEditingSupplier] = useState<string | null>(null);
  const [rateOk, setRateOk] = useState(false);
  const [askState, askPartners, asking] = useActionState<AskPartnersState, FormData>(askPartnersAction, {
    error: null,
  });
  const rateMissing = Boolean(props.rateMemory) && !rateOk;
  const router = useRouter();
  useEffect(() => {
    if (!askState.done) return;
    // Approvals has no live stream: look again while the Procurement Officer drafts (seconds offline,
    // up to a minute live) so the new approval shows up without a reload.
    const timers = [3_000, 10_000, 30_000, 60_000].map((ms) => setTimeout(() => router.refresh(), ms));
    return () => timers.forEach(clearTimeout);
  }, [askState, router]);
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
  // Editing opens the phone's folded draft; leaving edit mode leaves it as the person last set it.
  const draftFold = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (editing && draftFold.current) draftFold.current.open = true;
  }, [editing]);
  // Edit draft brings the editor to the person: the draft scrolls into view with the cursor in the message,
  // so nobody scrolls down to find it (and its own Done editing sits under it).
  const draftSection = useRef<HTMLElement>(null);
  const bodyField = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!editing) return;
    draftSection.current?.scrollIntoView({ block: 'start' });
    bodyField.current?.focus({ preventScroll: true });
  }, [editing]);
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
  const rateBatchChanged =
    props.rateBatch !== undefined &&
    (suppliersKept.length !== props.rateBatch.length ||
      props.rateBatch.some(
        (r) =>
          supplierEdits[r.partnerId] !== undefined &&
          (supplierEdits[r.partnerId]!.subject !== r.subject || supplierEdits[r.partnerId]!.body !== r.body),
      ));
  const editedPayload =
    rateBatchChanged && props.payload
      ? JSON.stringify({
          ...props.payload,
          requests: (
            props.payload.requests as Array<{
              partnerOrganizationId: string;
              message: Record<string, unknown>;
            }>
          )
            .filter((r) => suppliersKept.includes(r.partnerOrganizationId))
            .map((r) => {
              const e = supplierEdits[r.partnerOrganizationId];
              return e ? { ...r, message: { ...r.message, subject: e.subject, body: e.body } } : r;
            }),
        })
      : (changed || linkChanged || batchChanged) && props.payload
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
  const emptyBatch =
    (props.batch !== undefined && kept.length === 0) ||
    (props.rateBatch !== undefined && suppliersKept.length === 0);
  const pending = props.status === 'pending';
  const copyMode = props.crewMode === 'draft_only';
  const label = copyMode
    ? 'Copy text'
    : changed
      ? props.primaryLabel.replace(/^Approve/, 'Approve edited')
      : batchChanged
        ? `${props.primaryLabel} ${kept.length} of ${props.batch!.length}`
        : props.rateBatch && suppliersKept.length !== props.rateBatch.length
          ? `${props.primaryLabel} ${suppliersKept.length} of ${props.rateBatch.length}`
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

  const editButton = message ? (
    <Button
      id={idOf('approval-edit')}
      variant="secondary"
      aria-keyshortcuts="e"
      aria-pressed={editing}
      onClick={() => setEditing((e) => !e)}
      disabled={!props.decidable}
      disabledReason={props.blockedReason ?? undefined}
      className={props.variant === 'mobile' ? 'bar-side' : undefined}
    >
      {editing ? 'Done editing' : props.variant === 'mobile' ? 'Edit' : 'Edit draft'}
    </Button>
  ) : null;
  const approveButton = (
    <Button
      id={idOf('approval-approve')}
      variant="primary"
      aria-keyshortcuts="a"
      loading={approving}
      disabled={!props.decidable || needsChoice || emptyBatch || rateMissing}
      disabledReason={
        props.blockedReason ??
        (needsChoice
          ? 'Pick the shipment this email belongs to.'
          : emptyBatch
            ? 'Keep at least one invoice, or reject the batch.'
            : rateMissing
              ? 'Tick "I confirm this rate" first.'
              : undefined)
      }
      onClick={onPrimary}
      className={props.variant === 'mobile' ? 'bar-main' : undefined}
    >
      {label}
      {props.variant === 'desktop' ? (
        <span aria-hidden="true">
          <Kbd>A</Kbd>
        </span>
      ) : null}
    </Button>
  );
  const decision = pending ? (
    props.variant === 'mobile' ? (
      <>
        {editButton}
        {approveButton}
      </>
    ) : (
      <>
        <Button
          id={idOf('approval-reject')}
          variant="secondary"
          aria-keyshortcuts="r"
          onClick={() => setRejecting(true)}
          disabled={!props.rejectable}
          disabledReason={props.rejectBlockedReason ?? undefined}
        >
          Reject
        </Button>
        {props.extraActions}
        {editButton}
        {approveButton}
      </>
    )
  ) : props.status === 'failed' ? (
    <form action={retry} className="cluster" style={{ gap: 8 }}>
      <input type="hidden" name="id" value={props.id} />
      <input type="hidden" name="checksConfirmed" value={retryState.confirmChecks ? 'true' : 'false'} />
      {props.actingAs ? <OperatorConfirm name={props.actingAs} verb="sending" /> : null}
      <Button type="submit" variant="primary" loading={retrying}>
        {retryState.confirmChecks ? 'Retry anyway' : 'Retry'}
      </Button>
    </form>
  ) : hand ? (
    <form action={markSent} className="cluster" style={{ gap: 8 }} aria-label="Send it from your mailbox">
      <input type="hidden" name="id" value={props.id} />
      <StatusDot tone="info">Ready to send from your mailbox</StatusDot>
      {props.actingAs ? <OperatorConfirm name={props.actingAs} verb="sending" /> : null}
      <Button
        type="button"
        variant="secondary"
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
      <Button href={mailtoHref(hand)} variant="secondary">
        Open in email app
      </Button>
      <Button type="submit" variant="primary" loading={markingSent}>
        Mark as sent
      </Button>
      {hand.attachments.length > 0 ? (
        <span className="meta" style={{ flexBasis: '100%' }}>
          Attach before sending: {hand.attachments.map((a) => a.filename).join(', ')} (an email app link
          cannot carry files).
        </span>
      ) : null}
    </form>
  ) : props.statusText ? (
    <StatusDot
      tone={
        props.status === 'executed' || props.status === 'copied'
          ? 'ok'
          : props.status === 'rejected'
            ? 'muted'
            : 'info'
      }
    >
      <span role="status">{props.statusText}</span>
    </StatusDot>
  ) : null;

  const errors = [
    approveState.error,
    rejectState.error,
    retryState.error,
    retryState.confirmChecks,
    sentState.error,
  ].filter(Boolean);
  const memoryNotice =
    props.rateMemory && pending ? (
      <Notice
        icon={<History size={14} aria-hidden="true" />}
        tone="warn"
        title="Price from rate memory"
        className="ap-memory"
        actions={
          <>
            <label className="check">
              <input
                type="checkbox"
                checked={rateOk}
                onChange={(e) => setRateOk(e.target.checked)}
                disabled={!props.decidable}
              />
              <span>I confirm this rate</span>
            </label>
            {/* Asked once, the button gives way to what happens next, so it is neither missed nor clicked twice. */}
            {askState.done ? (
              <p role="status">
                <StatusDot tone="info">{askState.done}</StatusDot>
              </p>
            ) : (
              <form action={askPartners}>
                <input type="hidden" name="quoteId" value={props.rateMemory.quoteId} />
                {props.actingAs ? <OperatorConfirm name={props.actingAs} verb="deciding" /> : null}
                <Button
                  type="submit"
                  variant="secondary"
                  size="sm"
                  loading={asking}
                  disabled={!props.decidable}
                >
                  Ask partners for fresh rates
                </Button>
              </form>
            )}
          </>
        }
      >
        {props.rateMemory.banner.replace(/^Price from rate memory: /, '')}
      </Notice>
    ) : null;
  const problems = (
    <>
      {memoryNotice}
      {askState.error ? (
        <p className="ap-err" role="alert">
          {askState.error}
        </p>
      ) : null}
      {props.notice ? (
        <p role="status" className="ap-note">
          <StatusDot tone="warn">{props.notice}</StatusDot>
        </p>
      ) : null}
      {props.executionError ? (
        <p className="ap-err" role="alert">
          Could not send: {props.executionError}
        </p>
      ) : null}
      {errors.map((e) => (
        <p key={e} className="ap-err" role="alert">
          {e}
        </p>
      ))}
    </>
  );
  const header =
    props.variant === 'mobile' ? (
      <section className="ap-head-m" aria-label={props.title}>
        <span className="meta">{props.crewLabel}</span>
        <h2 className="ap-title-m">{props.title}</h2>
        <span className="meta">{props.contextShort ?? props.context}</span>
        {!pending && decision ? <div className="ap-state">{decision}</div> : null}
        {problems}
      </section>
    ) : (
      <section className="ap-head" aria-label={props.title}>
        <div className="ap-head-row">
          <div className="ap-head-text">
            <div className="cluster" style={{ gap: 8 }}>
              <Badge tone="accent">{props.kindLabel}</Badge>
              <span className="meta">{props.crewLabel}</span>
            </div>
            <h2 className="ap-title">{props.title}</h2>
            <span className="meta">{props.context}</span>
          </div>
          <div className="ap-actions">{decision}</div>
        </div>
        {problems}
      </section>
    );

  const picker = props.linkChoices ? (
    <section className="panel pad" aria-label="Which shipment">
      <fieldset className="ap-fieldset">
        <legend className="h2">Which shipment is this email about?</legend>
        {props.linkChoices.map((c) => (
          <label key={c.id} className="check">
            <input
              type="radio"
              name={`link-${props.variant}`}
              value={c.id}
              checked={chosen === c.id}
              disabled={!pending || !props.decidable}
              onChange={() => setChosen(c.id)}
            />
            <span className="mono">{c.label}</span>
          </label>
        ))}
      </fieldset>
    </section>
  ) : null;

  const batchPicker =
    props.batch && pending ? (
      <section className="panel pad" aria-label="In this batch">
        <fieldset className="ap-fieldset">
          <legend className="h2">In this batch</legend>
          <span className="meta">Untick an invoice to leave it for the next batch.</span>
          {props.batch.map((i) => (
            <label key={i.id} className="check">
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
      </section>
    ) : null;

  const rateBatchSection = props.rateBatch ? (
    <section className="sec" aria-label="Rate requests">
      <div className="sec-head">
        <h3 className="h2">
          {props.rateBatch.length} rate request{props.rateBatch.length === 1 ? '' : 's'}
        </h3>
        <span className="meta">One email per supplier. Untick one to leave it out, or edit its email.</span>
      </div>
      <ul className="group plain-list" aria-label="Suppliers asked">
        {props.rateBatch.map((r) => {
          const e = supplierEdits[r.partnerId] ?? { subject: r.subject, body: r.body };
          const isEditing = editingSupplier === r.partnerId;
          const keptHere = suppliersKept.includes(r.partnerId);
          return (
            <li key={r.partnerId} className="item stack" style={{ alignItems: 'stretch', gap: 8 }}>
              <div className="cluster" style={{ justifyContent: 'space-between', gap: 8 }}>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={keptHere}
                    disabled={!pending || !props.decidable}
                    onChange={(ev) =>
                      setSuppliersKept((k) =>
                        ev.target.checked ? [...k, r.partnerId] : k.filter((id) => id !== r.partnerId),
                      )
                    }
                  />
                  <span>
                    <strong>{r.name}</strong>
                    <span className="meta"> · {r.to}</span>
                    {r.legLabel ? <span className="meta"> · {r.legLabel}</span> : null}
                  </span>
                </label>
                {pending && props.decidable && keptHere ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setSupplierEdits((m) => ({ ...m, [r.partnerId]: e }));
                      setEditingSupplier(isEditing ? null : r.partnerId);
                    }}
                  >
                    {isEditing ? 'Done editing' : 'Edit email'}
                  </Button>
                ) : null}
              </div>
              {r.reason ? <span className="meta">Why: {r.reason}</span> : null}
              {r.contact ? (
                <span className="meta">
                  To {r.contact.who}: {r.contact.reason}
                  {r.contact.flag ? (
                    <>
                      {' '}
                      <Badge tone="warn">{r.contact.flag}</Badge>
                    </>
                  ) : null}
                </span>
              ) : null}
              {isEditing ? (
                <>
                  <Label label="Subject">
                    <Input
                      value={e.subject}
                      onChange={(ev) =>
                        setSupplierEdits((m) => ({ ...m, [r.partnerId]: { ...e, subject: ev.target.value } }))
                      }
                    />
                  </Label>
                  <Label label="Message">
                    <Textarea
                      value={e.body}
                      rows={12}
                      onChange={(ev) =>
                        setSupplierEdits((m) => ({ ...m, [r.partnerId]: { ...e, body: ev.target.value } }))
                      }
                    />
                  </Label>
                </>
              ) : (
                <details>
                  <summary className="meta">{e.subject}</summary>
                  <p className="next-letter" dir="auto">
                    {e.body}
                  </p>
                </details>
              )}
            </li>
          );
        })}
      </ul>
      {approveState.fieldErrors?.map((f) => (
        <p key={f.path} className="ap-err" role="alert">
          {f.message}
        </p>
      ))}
      {props.rateBatchNeedsPick?.length ? (
        <p className="meta" role="status">
          Not in this batch, no contact fits:{' '}
          {props.rateBatchNeedsPick
            .map((n) => (n.legLabel ? `${n.name} (${n.legLabel})` : n.name))
            .join(', ')}
          . Pick a contact for them on the quote.
        </p>
      ) : null}
      {pending ? props.rateBatchAdd : null}
    </section>
  ) : null;

  const draft = message ? (
    <section
      ref={draftSection}
      className="sec ap-draft"
      aria-label={props.variant === 'desktop' ? 'Draft' : undefined}
    >
      <div className="sec-head">
        <h3 className="h2">{message.channel === 'whatsapp' ? 'Draft message' : 'Draft reply'}</h3>
        <span className="meta">
          {LANGUAGE[message.language]}
          {message.channel === 'email' && props.fromAddress ? ` · sends from ${props.fromAddress}` : ''}
          {message.channel === 'whatsapp' ? ` · WhatsApp to ${message.to}` : ''}
        </span>
      </div>
      <div className="panel">
        {message.channel === 'email' ? (
          <div className="ap-to">
            To{' '}
            {message.to.map((r, i) => (
              <span key={r.email}>
                {i > 0 ? ', ' : ''}
                {r.name ? (
                  <>
                    <span className="ap-to-name">{r.name}</span> &lt;{r.email}&gt;
                  </>
                ) : (
                  <span className="ap-to-name">{r.email}</span>
                )}
              </span>
            ))}
          </div>
        ) : null}
        <div className="ap-body">
          {editing ? (
            <>
              {message.channel === 'email' ? (
                <Label label="Subject">
                  <Input value={subject} onChange={(e) => setSubject(e.target.value)} />
                </Label>
              ) : null}
              <Label label="Message">
                <Textarea ref={bodyField} value={body} rows={14} onChange={(e) => setBody(e.target.value)} />
              </Label>
              {approveState.fieldErrors?.map((f) => (
                <p key={f.path} className="ap-err" role="alert">
                  {f.message}
                </p>
              ))}
              {props.variant === 'desktop' ? (
                // The editor's own controls, under the text: no scrolling back up to finish (the phone
                // keeps them in its action bar). The header's buttons stay the keyboard's (E, A).
                <div className="ap-edit-bar">
                  <Button variant="secondary" onClick={() => setEditing(false)}>
                    Done editing
                  </Button>
                  {pending ? (
                    <Button
                      variant="primary"
                      loading={approving}
                      disabled={!props.decidable || needsChoice || emptyBatch || rateMissing}
                      onClick={onPrimary}
                    >
                      {label}
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : (
            // One paragraph per block of the draft, spaced like the design's letter.
            body.split(/\n\s*\n/).map((paragraph, i) => (
              <p key={i} className="ap-text" dir="auto">
                {keepHyphenatedWords(paragraph)}
              </p>
            ))
          )}
        </div>
      </div>
      {message.attachments.length > 0 ? (
        <span className="meta">
          Attached:{' '}
          {message.attachments.map((a, i) => (
            <span key={a.fileId}>
              {i > 0 ? ', ' : ''}
              <a className="lnk" href={`/api/files/${a.fileId}`} target="_blank" rel="noreferrer">
                {a.filename}
              </a>
            </span>
          ))}
        </span>
      ) : null}
      {changed && !editing ? (
        <span className="meta">Edited · your changes are sent and remembered.</span>
      ) : null}
      {props.signedByApprover && pending ? (
        <span className="meta">Signed with your name when you approve.</span>
      ) : null}
    </section>
  ) : null;

  const forms = (
    <>
      <form ref={approveForm} action={approve} hidden>
        <input type="hidden" name="id" value={props.id} />
        <input type="hidden" name="next" value={props.nextHref} />
        <input type="hidden" name="editedPayload" value={editedPayload} />
        <input ref={confirmed} type="hidden" name="operatorConfirmed" value="false" />
        <input ref={checksConfirmed} type="hidden" name="checksConfirmed" value="false" />
        <input type="hidden" name="rateConfirmed" value={rateOk ? 'true' : 'false'} />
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
        description={
          props.rateBatch
            ? `${suppliersKept.length} email${suppliersKept.length === 1 ? '' : 's'}, one to each supplier ticked, go out as soon as you confirm.`
            : sendSummary(message)
        }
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
          <fieldset className="ap-fieldset" style={{ margin: '0 0 12px' }}>
            <legend className="sr-only">Reason</legend>
            {(props.rateMemory ? [MEMORY_REASON, ...REASONS] : REASONS).map((r) => (
              <label key={r.key} className="check">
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
            <p className="ap-err" role="alert">
              {rejectState.error}
            </p>
          ) : null}
          <div className="dlg-actions">
            <Button variant="ghost" onClick={() => setRejecting(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={rejectingNow}>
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
        {rateBatchSection}
        {props.mobileChecks || (draft && message) ? (
          <div className="group folds">
            {props.mobileChecks}
            {draft && message ? (
              // The draft folds into one row on the phone (design/screens/PhoneApproval); editing opens it.
              <section aria-label="Draft">
                <details className="fold" ref={draftFold}>
                  <summary>
                    <span className="fold-ico-m" aria-hidden="true">
                      {message.channel === 'whatsapp' ? (
                        <MessageCircle size={18} strokeWidth={1.8} />
                      ) : (
                        <Mail size={18} strokeWidth={1.8} />
                      )}
                    </span>
                    <span className="fold-main">
                      <span className="item-title">
                        {message.channel === 'whatsapp' ? 'Draft message' : 'Draft reply'}
                      </span>
                      <span className="meta">
                        {message.channel === 'email'
                          ? `To ${message.to.map((r) => r.name ?? r.email).join(', ')} · ${LANGUAGE[message.language]}`
                          : `WhatsApp · ${LANGUAGE[message.language]}`}
                      </span>
                    </span>
                  </summary>
                  <div className="fold-body">{draft}</div>
                </details>
              </section>
            ) : null}
          </div>
        ) : null}
        {props.mobileAfterDraft}
        {pending ? (
          <div className="cluster" style={{ gap: 8 }}>
            <Button
              variant="secondary"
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
        {pending ? <StickyActionBar>{decision}</StickyActionBar> : null}
        {forms}
      </>
    );
  }
  return (
    <section aria-label={`${props.title} detail`} className="ap-detail">
      {header}
      {props.facts}
      <div className="ap-cols">
        <div className="ap-main">
          {props.main}
          {picker}
          {batchPicker}
          {rateBatchSection}
          {!props.draftInMain || editing || changed ? draft : null}
          {props.afterDraft}
        </div>
        {props.aside ? (
          <aside aria-label="Source and checks" className="ap-aside">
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
    <label className="check">
      <input type="checkbox" name="operatorConfirmed" value="true" required />
      <span>
        I am {verb} as {name}
      </span>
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
      const go = (href: string) => {
        keepListScroll('approval-queue-list', href);
        window.location.assign(href);
      };
      switch (event.key) {
        case 'j':
          if (nextHref) go(nextHref);
          break;
        case 'k':
          if (prevHref) go(prevHref);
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
