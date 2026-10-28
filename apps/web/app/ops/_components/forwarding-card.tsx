import { forwardingRepo, type OperatorDb } from '@marsa/db';
import { Card, CardHeader, Chip, DataTable, Stack } from '@marsa/ui/legacy';
import { env } from '@/lib/server';
import { checkForwardingAction } from '../actions';
import { opsAgo } from '../_lib/format';
import { OpsForm } from '../tenants/forms';

// /ops (B102): the shared forwarding mailbox — its last read, the aliases it routes, the emails it
// refused — and "Check forwarded mail now", since the demo environment only runs while it is awake.

const REASONS: Record<string, string> = {
  no_alias: 'No client alias',
  several_tenants: 'Several clients',
  sender_not_allowed: 'Sender not allowed',
  auth_failed: 'Failed authentication',
  auth_missing: 'No authentication results',
  rate_limited: 'Daily limit',
  too_large: 'Too large',
  unreadable: 'Unreadable',
};

export async function ForwardingCard({ op, now }: { op: OperatorDb; now: Date }) {
  const account = env().FORWARDING_IMAP_USER?.toLowerCase() ?? null;
  const view = await forwardingRepo.opsOverview(op, account ?? '');
  const state = view.state;
  return (
    <Card as="section" aria-label="Email forwarding" style={{ marginTop: 16 }}>
      <Stack gap={12}>
        <CardHeader
          title="Email forwarding"
          subtitle={
            account
              ? `${account} · last read ${opsAgo(state?.lastRunAt ?? null, now)} · ${view.aliases.length} client alias${view.aliases.length === 1 ? '' : 'es'}`
              : 'Not set up on this server (FORWARDING_IMAP_*).'
          }
        />
        {state?.lastError ? (
          <Chip tone="crit" dot>
            {state.lastError}
          </Chip>
        ) : null}
        <OpsForm
          action={checkForwardingAction}
          hidden={{}}
          submit="Check forwarded mail now"
          variant="primary"
        />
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
            { key: 'subject', header: 'Subject', render: (r) => r.subject ?? '—' },
          ]}
        />
      </Stack>
    </Card>
  );
}
