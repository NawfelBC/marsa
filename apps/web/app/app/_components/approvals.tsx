import { CREW } from '@marsa/core/crew';
import { ageLabel, agoLabel, clockTime } from '@marsa/core/metrics';
import type { ApprovalKind } from '@marsa/core/enums';
import type { approvalsRepo, metrics } from '@marsa/db';
import { Button, CrewIcon, IconTile, ListRow, MobileListItem, Timeline } from '@marsa/ui';
import { TriangleAlert } from 'lucide-react';
import { QuickApprove } from '../approvals/_components/quick-approve';

type Pending = approvalsRepo.PendingApproval;

// How approvals and crew activity read in lists (02 §2.4): the tile colour says what kind of decision it
// is, quotes and chases offer the send action, mismatches and invoices open their page.

function tone(a: Pick<Pending, 'kind' | 'evidence'>): 'accent' | 'warn' | 'crit' {
  if (a.kind === 'post_supplier_invoice' && a.evidence.issue === 'vat') return 'crit';
  if (
    a.kind === 'resolve_mismatch' ||
    a.kind === 'post_supplier_invoice' ||
    a.kind === 'bill_unbilled_cost'
  ) {
    return 'warn';
  }
  return 'accent';
}

export function tile(a: Pick<Pending, 'kind' | 'evidence' | 'crewRoleKey'>) {
  const t = tone(a);
  return (
    <IconTile tone={t}>
      {t === 'crit' ? (
        <TriangleAlert size={18} strokeWidth={1.8} aria-hidden="true" />
      ) : (
        <CrewIcon role={a.crewRoleKey} />
      )}
    </IconTile>
  );
}

const SEND_LABEL: Partial<Record<ApprovalKind, string>> = {
  send_quote: 'Approve & send',
  send_chase: 'Send chase',
  send_followup: 'Approve & send',
  send_email: 'Approve & send',
  send_whatsapp: 'Approve & send',
};

const LINK_LABEL: Partial<Record<ApprovalKind, string>> = {
  resolve_mismatch: 'Compare documents',
  post_supplier_invoice: 'Open invoice',
  bill_unbilled_cost: 'Review billing',
  submit_tender: 'Review submission',
  send_payment_reminder: 'Review reminder',
};

/** A mismatch opens its Document cross-check (02 §2.7); everything else its approval. */
export const approvalHref = (a: Pick<Pending, 'id' | 'kind'>) =>
  a.kind === 'resolve_mismatch' ? `/app/checks/${a.id}` : `/app/approvals/${a.id}`;

/** Desktop row: crew tile, "Role · 4 min ago", title, summary and the actions for its kind. */
export function ApprovalRow({
  approval,
  now,
  actingAs = false,
}: {
  approval: Pending;
  now: Date;
  actingAs?: boolean;
}) {
  // An operator acting as a user confirms every decision on the detail screen (07 §4.8).
  const send = actingAs ? undefined : SEND_LABEL[approval.kind];
  return (
    <ListRow
      tile={tile(approval)}
      meta={`${CREW[approval.crewRoleKey].title} · ${agoLabel(approval.createdAt, now)}`}
      title={approval.title}
      desc={approval.summary}
      actions={
        send ? (
          <>
            <Button href={approvalHref(approval)}>Review</Button>
            <QuickApprove id={approval.id} label={send} next="/app" />
          </>
        ) : (
          <Button href={approvalHref(approval)}>{LINK_LABEL[approval.kind] ?? 'Review'}</Button>
        )
      }
    />
  );
}

/** Phone item: the first one carries Review / Approve, the rest are links. */
export function ApprovalItem({
  approval,
  now,
  first,
  actingAs = false,
}: {
  approval: Pending;
  now: Date;
  first: boolean;
  actingAs?: boolean;
}) {
  const meta = `${CREW[approval.crewRoleKey].title} · ${first ? agoLabel(approval.createdAt, now) : ageLabel(approval.createdAt, now)}`;
  const send = actingAs ? undefined : SEND_LABEL[approval.kind];
  if (first && send) {
    return (
      <MobileListItem
        selected
        metaAccent
        tile={tile(approval)}
        meta={meta}
        title={approval.title}
        desc={approval.summary}
        actions={
          <>
            <Button href={approvalHref(approval)}>Review</Button>
            <QuickApprove id={approval.id} label={send} next="/app" />
          </>
        }
      />
    );
  }
  return (
    <MobileListItem
      tile={tile(approval)}
      meta={meta}
      title={approval.title}
      desc={approval.summary}
      href={approvalHref(approval)}
    />
  );
}

/** Live crew activity: summary, then "09:42 · context"; the newest entry has the "now" dot. */
export function ActivityTimeline({
  entries,
  timeZone,
}: {
  entries: metrics.ActivityEntry[];
  timeZone: string;
}) {
  return (
    <Timeline
      label="Live crew activity"
      items={entries.map((e, i) => ({
        id: e.id,
        title: e.summary,
        meta: [clockTime(e.at, timeZone), e.context].filter(Boolean).join(' · '),
        state: i === 0 ? 'now' : 'done',
      }))}
    />
  );
}
