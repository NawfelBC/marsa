import { CREW, type CrewRoleKey } from './crew';
import { formatMoney } from './format/money';
import { CLASSIFICATION_LABEL } from './inbound';

// "Incoming" on Live (B280): one card per email or WhatsApp message from the moment it is stored, then its
// path (read, classified, handed to a crew member) and where it ended (a priced draft, suppliers asked,
// the customer asked, a person, set aside). Every word is built here by code from stored facts; the model
// never writes one. A failed step is always shown: nothing ends silently.

export interface IncomingTask {
  roleKey: CrewRoleKey;
  kind: string;
  status: 'running' | 'done' | 'waiting_approval' | 'failed';
  title: string;
  summary: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface IncomingApproval {
  id: string;
  kind: string;
  status: string;
  title: string;
  amountMinor: number | null;
  currency: string | null;
}

export interface IncomingInput {
  message: {
    id: string;
    channel: 'email' | 'whatsapp';
    fromName: string | null;
    fromAddress: string | null;
    subject: string | null;
    attachments: string[];
    status: string;
    classification: string | null;
    ignoredReason: string | null;
    storedAt: string;
    simulated: boolean;
    forwardedBy: string | null;
  };
  /** The crew's tasks on the message, its quote and its rate request, oldest first. */
  tasks: IncomingTask[];
  quote: {
    id: string;
    number: string;
    status: string;
    handedToPersonReason: string | null;
    route: string | null;
  } | null;
  rateRequest: { id: string; ref: string; status: string; suppliers: number } | null;
  /** Approvals on the message, its quote, its rate request or its files, newest first. */
  approvals: IncomingApproval[];
  /** Real now: work still going after `STUCK_AFTER_MS` is shown as stuck, never as working forever. */
  now: string;
}

/** An email still on its way after this long is shown as stuck, for a person to look at. */
export const STUCK_AFTER_MS = 10 * 60_000;

export type StepState = 'done' | 'working' | 'waiting' | 'failed';
export type ResultTone = 'ok' | 'accent' | 'warn' | 'muted' | 'crit' | 'working';

export interface IncomingCard {
  id: string;
  href: string;
  from: string;
  subject: string;
  channel: 'email' | 'whatsapp';
  attachments: string[];
  simulated: boolean;
  forwardedBy: string | null;
  storedAt: string;
  steps: Array<{ key: 'stored' | 'read' | 'classified' | 'handed'; label: string; state: StepState }>;
  result: { tone: ResultTone; label: string; detail: string | null; href: string | null };
}

/** Who picks a classification up when no downstream task is recorded yet (the coordinator's follow-ups). */
const HANDED_BY_CLASS: Partial<Record<string, CrewRoleKey>> = {
  quote_request: 'pricing_officer',
  rate_reply: 'procurement_officer',
  payment: 'credit_controller',
  supplier_invoice: 'accounts_payable_officer',
  document_submission: 'documentation_officer',
};

const LIVE_APPROVAL = new Set(['pending', 'approved', 'executing']);
const DONE_APPROVAL = new Set(['executed', 'copied']);

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function incomingCard(input: IncomingInput): IncomingCard {
  const { message: m, tasks, quote, rateRequest, approvals } = input;
  const from = m.fromName?.trim() || m.fromAddress || 'Unknown sender';
  const subject = m.subject?.trim() || (m.channel === 'whatsapp' ? 'WhatsApp message' : '(no subject)');
  const read = tasks.find((t) => t.kind === 'message.process');
  const downstream = tasks.filter((t) => t.kind !== 'message.process');
  const failed = [...tasks].reverse().find((t) => t.status === 'failed');

  const steps: IncomingCard['steps'] = [
    {
      key: 'stored',
      label:
        m.attachments.length > 0 ? `Stored with ${plural(m.attachments.length, 'attachment')}` : 'Stored',
      state: 'done',
    },
  ];
  const stillNew = m.status === 'new';
  steps.push(
    read?.status === 'failed'
      ? { key: 'read', label: 'Reading failed · trying again', state: 'failed' }
      : read?.status === 'running' || (stillNew && read)
        ? { key: 'read', label: 'Reading now', state: 'working' }
        : stillNew
          ? { key: 'read', label: 'Waiting to be read', state: 'waiting' }
          : { key: 'read', label: `Read by the ${CREW.operations_coordinator.title}`, state: 'done' },
  );
  if (!stillNew) {
    if (m.status === 'ignored')
      steps.push({
        key: 'classified',
        label: `Set aside · ${(m.ignoredReason ?? 'not for the crew').replace(/_/g, ' ')}`,
        state: 'done',
      });
    else if (m.classification)
      steps.push({
        key: 'classified',
        label:
          m.classification === 'other'
            ? 'Not sure what it is'
            : `Read as ${(CLASSIFICATION_LABEL[m.classification] ?? m.classification.replace(/_/g, ' ')).toLowerCase()}`,
        state: 'done',
      });
    const handedRole =
      downstream.find((t) => t.roleKey !== 'operations_coordinator')?.roleKey ??
      (m.status !== 'ignored' && m.classification ? HANDED_BY_CLASS[m.classification] : undefined);
    if (handedRole)
      steps.push({
        key: 'handed',
        label: `Handed to the ${CREW[handedRole].title}`,
        state: downstream.some((t) => t.roleKey === handedRole) ? 'done' : 'waiting',
      });
  }

  return {
    id: m.id,
    href: `/app/inbox/${m.id}`,
    from,
    subject,
    channel: m.channel,
    attachments: m.attachments,
    simulated: m.simulated,
    forwardedBy: m.forwardedBy,
    storedAt: m.storedAt,
    steps,
    result: stuck(resultOf({ m, quote, rateRequest, approvals, downstream, failed, stillNew, read }), {
      storedAt: m.storedAt,
      now: input.now,
      href: quote ? `/app/quotes/${quote.id}` : `/app/inbox/${m.id}`,
    }),
  };
}

function stuck(
  result: IncomingCard['result'],
  at: { storedAt: string; now: string; href: string },
): IncomingCard['result'] {
  if (result.tone !== 'working') return result;
  if (Date.parse(at.now) - Date.parse(at.storedAt) < STUCK_AFTER_MS) return result;
  return {
    tone: 'crit',
    label: 'Stuck for over 10 minutes · a person takes over',
    detail: `Last state: ${result.label.toLowerCase()}`,
    href: result.href ?? at.href,
  };
}

function resultOf(x: {
  m: IncomingInput['message'];
  quote: IncomingInput['quote'];
  rateRequest: IncomingInput['rateRequest'];
  approvals: IncomingApproval[];
  downstream: IncomingTask[];
  failed: IncomingTask | undefined;
  stillNew: boolean;
  read: IncomingTask | undefined;
}): IncomingCard['result'] {
  const { m, quote, rateRequest, approvals, downstream, failed } = x;
  const live = approvals.filter((a) => LIVE_APPROVAL.has(a.status));
  const approvalHref = (a: IncomingApproval) => `/app/approvals/${a.id}`;
  const quoteHref = quote ? `/app/quotes/${quote.id}` : null;
  const priced = live.find((a) => a.kind === 'send_quote');
  const route = quote?.route ? ` · ${quote.route}` : '';

  if (priced)
    return {
      tone: 'ok',
      label: 'Priced draft ready for review',
      detail: `${quote?.number ?? priced.title}${route}${
        priced.amountMinor !== null && priced.currency
          ? ` · ${formatMoney(priced.amountMinor, priced.currency)}`
          : ''
      }`,
      href: approvalHref(priced),
    };
  const sheet = live.find((a) => a.kind === 'import_rate_sheet');
  if (sheet)
    return {
      tone: 'accent',
      label: 'Import this rate sheet?',
      detail: sheet.title,
      href: approvalHref(sheet),
    };
  const batch = live.find((a) => a.kind === 'send_rate_requests');
  if (batch)
    return {
      tone: 'accent',
      label: 'Supplier requests drafted for review',
      detail: `${rateRequest?.ref ?? batch.title}${rateRequest && rateRequest.suppliers > 0 ? ` · ${plural(rateRequest.suppliers, 'supplier')}` : ''}${route}`,
      href: approvalHref(batch),
    };
  if (rateRequest && rateRequest.status !== 'drafted')
    return {
      tone: 'accent',
      label: 'Suppliers asked',
      detail: `${rateRequest.ref}${rateRequest.suppliers > 0 ? ` · ${plural(rateRequest.suppliers, 'supplier')}` : ''}${route}`,
      href: quoteHref,
    };
  const ask = live.find((a) => (a.kind === 'send_email' || a.kind === 'send_whatsapp') && quote);
  if (ask)
    return {
      tone: 'accent',
      label: 'Customer asked for the missing details',
      detail: quote ? `${quote.number}${route}` : null,
      href: approvalHref(ask),
    };
  const link = live.find((a) => a.kind === 'link_message');
  if (link)
    return {
      tone: 'accent',
      label: 'Asked you which shipment it is about',
      detail: null,
      href: approvalHref(link),
    };
  const other = live[0];
  if (other)
    return {
      tone: 'accent',
      label: 'Draft waiting for review',
      detail: other.title,
      href: approvalHref(other),
    };
  // A crew member still on it: the quote's status is a step on the way (a draft before its approval).
  if (downstream.some((t) => t.status === 'running'))
    return {
      tone: 'working',
      label: quote ? 'Pricing now' : 'Working on it',
      detail: quote ? `${quote.number}${route}` : null,
      href: quoteHref,
    };
  // A reason on a quote still waiting for suppliers is pricing's note ("No rate for this lane"), not a
  // hand-over: only a draft left for a person is one (B282).
  if (quote?.status === 'needs_rates')
    return {
      tone: 'working',
      label: 'Finding suppliers to ask',
      detail: `${quote.number}${route}`,
      href: quoteHref,
    };
  if (quote?.handedToPersonReason)
    return {
      tone: 'warn',
      label: 'Handed to a person',
      detail: `${quote.handedToPersonReason}${quote ? ` · ${quote.number}` : ''}`,
      href: quoteHref,
    };
  if (failed)
    return {
      tone: 'crit',
      label: 'Could not finish · a person takes over',
      detail: failed.title,
      href: quoteHref ?? `/app/inbox/${m.id}`,
    };
  if (
    quote?.status === 'sent' ||
    approvals.some((a) => a.kind === 'send_quote' && DONE_APPROVAL.has(a.status))
  )
    return {
      tone: 'ok',
      label: 'Quote sent',
      detail: quote ? `${quote.number}${route}` : null,
      href: quoteHref,
    };
  if (quote && (quote.status === 'extracting' || quote.status === 'pricing'))
    return { tone: 'working', label: 'Pricing now', detail: `${quote.number}${route}`, href: quoteHref };
  if (quote && quote.status === 'draft')
    return {
      tone: 'warn',
      label: 'Draft left for a person',
      detail: `${quote.number}${route}`,
      href: quoteHref,
    };
  if (x.stillNew)
    return { tone: 'working', label: x.read ? 'Reading now' : 'Just arrived', detail: null, href: null };
  if (m.status === 'needs_review')
    return { tone: 'warn', label: 'Left for a person in Inbox', detail: null, href: `/app/inbox/${m.id}` };
  if (m.status === 'ignored')
    return {
      tone: 'muted',
      label: 'Set aside',
      detail: (m.ignoredReason ?? '').replace(/_/g, ' ') || null,
      href: `/app/inbox/${m.id}`,
    };
  // A quote request is always followed by pricing: until its quote exists, it is on its way.
  if (m.classification === 'quote_request')
    return { tone: 'working', label: 'Handing to pricing', detail: null, href: null };
  const done = [...downstream].reverse().find((t) => t.status === 'done' && t.summary);
  return {
    tone: 'ok',
    label: 'Filed',
    detail: done?.summary ?? null,
    href: `/app/inbox/${m.id}`,
  };
}
