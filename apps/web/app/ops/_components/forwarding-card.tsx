import { forwardingRepo, type OperatorDb } from '@marsa/db';
import { DataTable, Panel, Section, StatusDot } from '@marsa/ui';
import { env } from '@/lib/server';
import { checkForwardingAction } from '../actions';
import { opsAgo } from '../_lib/format';
import { OpsForm } from '../tenants/forms';

// /ops (B102): the shared forwarding mailbox — its last read, the aliases it routes, the emails it
// refused — and "Check forwarded mail now", since the demo environment only runs while it is awake.

export const REASONS: Record<string, string> = {
  no_alias: 'No client alias',
  several_tenants: 'Several clients',
  sender_not_allowed: 'Sender not allowed',
  auth_failed: 'Failed authentication',
  auth_missing: 'No authentication results',
  rate_limited: 'Daily limit',
  guest_limit: 'Demo guest limit (hourly)',
  too_large: 'Too large',
  unreadable: 'Unreadable',
};

export async function ForwardingCard({ op, now }: { op: OperatorDb; now: Date }) {
  const account = env().FORWARDING_IMAP_USER?.toLowerCase() ?? null;
  const view = await forwardingRepo.opsOverview(op, account ?? '');
  const state = view.state;
  return (
    <Section
      title="Email forwarding"
      action={<OpsForm action={checkForwardingAction} hidden={{}} submit="Check forwarded mail now" inline />}
    >
      <span className="meta">
        {account
          ? `${account} · last read ${opsAgo(state?.lastRunAt ?? null, now)} · ${view.aliases.length} client alias${view.aliases.length === 1 ? '' : 'es'}`
          : 'Not set up on this server (FORWARDING_IMAP_*).'}
      </span>
      {state?.lastError ? <StatusDot tone="crit">{state.lastError}</StatusDot> : null}
      <Panel>
        <DataTable
          caption="Recently rejected forwarded emails"
          rows={view.rejections}
          rowKey={(r) => r.id}
          empty="Nothing rejected."
          columns={[
            { key: 'when', header: 'When', render: (r) => opsAgo(r.createdAt, now) },
            { key: 'reason', header: 'Reason', render: (r) => REASONS[r.reason] ?? r.reason },
            { key: 'from', header: 'From', mono: true, render: (r) => r.fromAddress ?? '—' },
            { key: 'alias', header: 'To', mono: true, render: (r) => r.alias ?? '—' },
            { key: 'subject', header: 'Subject', wrap: true, render: (r) => r.subject ?? '—' },
          ]}
        />
      </Panel>
    </Section>
  );
}
