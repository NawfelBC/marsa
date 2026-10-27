import { agoLabel, shortDate, clockTime } from '@marsa/core/metrics';
import { forwardingRepo, tenantsRepo } from '@marsa/db';
import { Card, CardHeader, Chip, EmptyState, ListRow, Stack } from '@marsa/ui';
import type { Metadata } from 'next';
import { CopyButton } from '@/app/ops/_components/copy-button';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { SettingsFrame } from '../_components/frame';

export const metadata: Metadata = { title: 'Email' };

// Settings › Email (B102): for a pilot client on email forwarding, the address their staff forward to,
// who may forward (changed by the operator only), the last email received, and the instruction to send
// to the team. A client with a connected mailbox sees where that lives instead.

function staffInstruction(address: string): string {
  return `Forward quote requests, shipping documents and supplier invoices to ${address}, with their attachments. Marsa files them on the right shipment within a few minutes.`;
}

export default async function EmailSettingsPage() {
  const { user, scope } = await requireAppUser('/app/settings/email');
  const [view, tenant, now] = await Promise.all([
    forwardingRepo.settingsView(scope),
    tenantsRepo.getTenant(scope),
    businessNow(scope),
  ]);
  const tz = tenant.timezone;
  if (!view) {
    return (
      <SettingsFrame section="email" title="Email" sub="How your emails reach the crew.">
        <Card as="section" aria-label="Email forwarding">
          <EmptyState title="Your mailboxes are connected directly">
            Marsa reads your mailboxes through the connection in{' '}
            <a href="/app/settings/connections">Settings › Connections</a>. Email forwarding is not set up.
          </EmptyState>
        </Card>
      </SettingsFrame>
    );
  }
  const instruction = staffInstruction(view.address);
  const senders = [...view.allowedSenderDomains.map((d) => `Anyone @${d}`), ...view.allowedSenderAddresses];
  const last = view.lastMessage;
  return (
    <SettingsFrame
      section="email"
      title="Email"
      sub="Your team forwards emails to Marsa. The crew reads them like any email: sorted, filed on the shipment, documents and invoices checked, quotes priced."
    >
      <Card as="section" aria-label="Your forwarding address">
        <Stack gap={12}>
          <CardHeader
            title="Your forwarding address"
            titleAs="h2"
            subtitle="Forward emails here from any email app, with their attachments."
          />
          <div className="m-cluster" style={{ gap: 10, flexWrap: 'wrap' }}>
            <span className="m-mono" style={{ fontSize: 17, fontWeight: 700, overflowWrap: 'anywhere' }}>
              {view.address}
            </span>
            <Chip tone="ok" dot>
              Active
            </Chip>
          </div>
          <h3 className="m-label">What to tell your team</h3>
          <p style={{ margin: 0 }} data-testid="forwarding-instruction">
            {instruction}
          </p>
          <div>
            <CopyButton text={instruction} label="Copy the instruction" />
          </div>
        </Stack>
      </Card>
      <Card as="section" aria-label="Who may forward">
        <Stack gap={12}>
          <CardHeader
            title="Who may forward"
            titleAs="h2"
            subtitle={
              user.operator
                ? 'Change these on the operator console, on this company’s page.'
                : 'Only these people’s emails are accepted; anything else is refused. Ask your operator to change them.'
            }
          />
          {senders.length === 0 ? (
            <EmptyState>
              No one yet: forwarded emails are refused until your operator adds your domain.
            </EmptyState>
          ) : (
            <div role="list" aria-label="Allowed senders" style={{ display: 'grid', gap: 8 }}>
              {senders.map((sender) => (
                <div role="listitem" key={sender}>
                  <ListRow title={<span style={{ overflowWrap: 'anywhere' }}>{sender}</span>} />
                </div>
              ))}
            </div>
          )}
        </Stack>
      </Card>
      <Card as="section" aria-label="Last email received">
        <Stack gap={12}>
          <CardHeader title="Last email received" titleAs="h2" />
          {last ? (
            <ListRow
              href={`/app/inbox/${last.id}`}
              meta={`${shortDate(last.createdAt, tz)} · ${clockTime(last.createdAt, tz)} · ${agoLabel(last.createdAt, now)}`}
              title={last.subject?.trim() || '(no subject)'}
              desc={[
                `From ${last.fromName ?? last.fromAddress ?? 'unknown sender'}`,
                last.forwardedByName || last.forwardedByAddress
                  ? `Forwarded by ${last.forwardedByName ?? last.forwardedByAddress}`
                  : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            />
          ) : (
            <EmptyState>Nothing yet. Forward one email to {view.address} to try it.</EmptyState>
          )}
        </Stack>
      </Card>
    </SettingsFrame>
  );
}
