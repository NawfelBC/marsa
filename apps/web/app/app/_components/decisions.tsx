import { CREW } from '@marsa/core/crew';
import { ageLabel, clockTime } from '@marsa/core/metrics';
import type { ApprovalKind } from '@marsa/core/enums';
import type { approvalsRepo, metrics } from '@marsa/db';
import { Button, IconTile } from '@marsa/ui';
import {
  BellRing,
  Coins,
  FileStack,
  FileWarning,
  Link2,
  Mail,
  MessageCircle,
  ReceiptText,
  Send,
  Tag,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import { SendAllChases } from '../approvals/_components/bulk-chases';

type Pending = approvalsRepo.PendingApproval;

// How a decision reads in a list (design/screens/Main "Waiting for you"): an icon square for its kind,
// tinted when it is a problem, the title, "summary · crew member", its age and one action.

const KIND_ICON: Record<ApprovalKind, LucideIcon> = {
  send_quote: Tag,
  send_email: Mail,
  send_whatsapp: MessageCircle,
  send_chase: Send,
  send_followup: Mail,
  send_payment_reminder: BellRing,
  send_rate_requests: Send,
  post_supplier_invoice: ReceiptText,
  resolve_mismatch: FileWarning,
  bill_unbilled_cost: Coins,
  submit_tender: FileStack,
  link_message: Link2,
};

const ACTION: Partial<Record<ApprovalKind, string>> = {
  send_quote: 'Review quote',
  send_chase: 'Review chase',
  resolve_mismatch: 'Compare documents',
  post_supplier_invoice: 'Check invoice',
  bill_unbilled_cost: 'Review billing',
  submit_tender: 'Review submission',
  send_payment_reminder: 'Review reminder',
};

export function decisionTone(a: Pick<Pending, 'kind' | 'evidence'>): 'crit' | 'warn' | undefined {
  if (a.kind === 'post_supplier_invoice' && a.evidence.issue === 'vat') return 'crit';
  if (a.kind === 'resolve_mismatch' || a.kind === 'post_supplier_invoice' || a.kind === 'bill_unbilled_cost')
    return 'warn';
  return undefined;
}

export function DecisionIcon({
  approval,
  size = 15,
}: {
  approval: Pick<Pending, 'kind' | 'evidence'>;
  size?: number;
}) {
  const tone = decisionTone(approval);
  const Glyph = tone === 'crit' ? TriangleAlert : KIND_ICON[approval.kind];
  return (
    <IconTile tone={tone}>
      <Glyph size={size} strokeWidth={1.8} aria-hidden="true" />
    </IconTile>
  );
}

/** A mismatch opens its Document cross-check (02 §2.7); everything else its approval. */
export const approvalHref = (a: Pick<Pending, 'id' | 'kind'>) =>
  a.kind === 'resolve_mismatch' ? `/app/checks/${a.id}` : `/app/approvals/${a.id}`;

export const decisionMeta = (a: Pick<Pending, 'summary' | 'crewRoleKey'>) =>
  [a.summary, CREW[a.crewRoleKey].title].filter(Boolean).join(' · ');

/** Desktop row (design/screens/Main). */
export function DecisionRow({ approval, now }: { approval: Pending; now: Date }) {
  return (
    <div className="row">
      <DecisionIcon approval={approval} />
      <div className="row-main">
        <span className="row-title">{approval.title}</span>
        <span className="meta">{decisionMeta(approval)}</span>
      </div>
      <span className="meta num row-age">{ageLabel(approval.createdAt, now)}</span>
      <Button size="sm" href={approvalHref(approval)} className="decision-action">
        {ACTION[approval.kind] ?? 'Review'}
      </Button>
    </div>
  );
}

/** Phone item (design/screens/PhoneHome): the whole row opens the decision. */
export function DecisionItem({ approval, now }: { approval: Pending; now: Date }) {
  return (
    <a href={approvalHref(approval)} className="item">
      <DecisionIcon approval={approval} size={16} />
      <span className="row-main">
        <span className="item-title">{approval.title}</span>
        <span className="meta">{approval.summary}</span>
      </span>
      <span className="meta num">{ageLabel(approval.createdAt, now)}</span>
    </a>
  );
}

/** One entry of "Waiting for you": an approval, or every waiting chase as one group. */
export type DecisionEntry = { approval: Pending } | { chases: Pending[] };

/**
 * Two or more chases read as one entry where the first of them stood ("3 shipments missing documents"):
 * identical "Send chase" rows repeat themselves and fill the screen with send buttons.
 */
export function groupChases(pending: Pending[]): DecisionEntry[] {
  const chases = pending.filter((a) => a.kind === 'send_chase');
  if (chases.length < 2) return pending.map((approval) => ({ approval }));
  return pending.flatMap((a): DecisionEntry[] =>
    a.kind !== 'send_chase' ? [{ approval: a }] : a === chases[0] ? [{ chases }] : [],
  );
}

export function chaseGroupText(chases: Pending[]) {
  // A chase without a shipment counts on its own.
  const shipments = new Set(chases.map((c) => c.shipmentId ?? c.id)).size;
  const what = [...new Set(chases.map((c) => c.title.replace(/^Chase:\s*/i, '')))];
  const newest = chases.reduce((a, b) => (b.createdAt > a.createdAt ? b : a));
  return {
    title: `${shipments} ${shipments === 1 ? 'shipment' : 'shipments'} missing documents`,
    meta: [
      ...what.map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w)),
      CREW[newest.crewRoleKey].title,
    ].join(' · '),
    newest,
  };
}

/**
 * The grouped chases. "Send all chases" only where the queue's bulk approval would accept them
 * (`canSendAll`); otherwise the row opens Approvals, where each chase is decided on its own.
 */
export function ChaseGroupRow({
  chases,
  now,
  canSendAll,
}: {
  chases: Pending[];
  now: Date;
  canSendAll: boolean;
}) {
  const text = chaseGroupText(chases);
  return (
    <div className="row">
      <DecisionIcon approval={chases[0]!} />
      <div className="row-main">
        <span className="row-title">{text.title}</span>
        <span className="meta">{text.meta}</span>
      </div>
      <span className="meta num row-age">{ageLabel(text.newest.createdAt, now)}</span>
      {canSendAll ? (
        <SendAllChases ids={chases.map((c) => c.id)} />
      ) : (
        <Button size="sm" href="/app/approvals" className="decision-action">
          Review chases
        </Button>
      )}
    </div>
  );
}

export function ChaseGroupItem({ chases, now }: { chases: Pending[]; now: Date }) {
  const text = chaseGroupText(chases);
  return (
    <a href="/app/approvals" className="item">
      <DecisionIcon approval={chases[0]!} size={16} />
      <span className="row-main">
        <span className="item-title">{text.title}</span>
        <span className="meta">{text.meta}</span>
      </span>
      <span className="meta num">{ageLabel(text.newest.createdAt, now)}</span>
    </a>
  );
}

/** Crew activity (design/screens/Main): the time, what happened, and its context. */
export function ActivityList({ entries, timeZone }: { entries: metrics.ActivityEntry[]; timeZone: string }) {
  return (
    <ol className="activity" aria-label="Crew activity">
      {entries.map((e) => (
        <li key={e.id}>
          <span className="meta num">{clockTime(e.at, timeZone)}</span>
          <div>
            <span>{e.summary}</span>
            {e.context ? <span className="meta">{e.context}</span> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}
