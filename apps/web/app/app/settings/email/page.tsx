import { forwardedSenderNote } from '@marsa/core/forwarding';
import { agoLabel, shortDate, clockTime } from '@marsa/core/metrics';
import { forwardingRepo, tenantsRepo } from '@marsa/db';
import { ListRow, StatusDot } from '@marsa/ui';
import type { Metadata } from 'next';
import { CopyButton } from '@/app/ops/_components/copy-button';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { SettingsFrame } from '../_components/frame';
import { SettingsSection } from '../_components/rows';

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
      <SettingsFrame section="email">
        <SettingsSection
          title="Your mailboxes are connected directly"
          meta={
            <>
              Marsa reads your mailboxes through the connection in{' '}
              <a href="/app/settings/connections" className="lnk">
                Connections
              </a>
              . Email forwarding is not set up.
            </>
          }
        />
      </SettingsFrame>
    );
  }
  const instruction = staffInstruction(view.address);
  const senders = [...view.allowedSenderDomains.map((d) => `Anyone @${d}`), ...view.allowedSenderAddresses];
  const last = view.lastMessage;
  return (
    <SettingsFrame section="email">
      <SettingsSection
        title="Your forwarding address"
        meta="Your team forwards emails to Marsa from any email app, with their attachments. The crew reads them like any email: sorted, filed on the shipment, documents and invoices checked, quotes priced."
      >
        <div className="set-address">
          <span className="mono">{view.address}</span>
          <StatusDot tone="ok">Active</StatusDot>
        </div>
        <div className="set-instruction">
          <b>What to tell your team</b>
          <p data-testid="forwarding-instruction">{instruction}</p>
          <div>
            <CopyButton text={instruction} label="Copy the instruction" />
          </div>
        </div>
      </SettingsSection>
      <SettingsSection
        title="Who may forward"
        meta={
          user.operator
            ? 'Change these on the operator console, on this company’s page.'
            : 'Only these people’s emails are accepted; anything else is refused. Ask your operator to change them.'
        }
      >
        {senders.length === 0 ? (
          <p className="meta">
            No one yet: forwarded emails are refused until your operator adds your domain.
          </p>
        ) : (
          <div role="list" aria-label="Allowed senders" className="panel">
            {senders.map((sender) => (
              <div role="listitem" key={sender} className="set-rule">
                <span className="set-wrap">{sender}</span>
              </div>
            ))}
          </div>
        )}
      </SettingsSection>
      <SettingsSection title="Last email received">
        {last ? (
          <div className="panel">
            <ListRow
              href={`/app/inbox/${last.id}`}
              title={last.subject?.trim() || '(no subject)'}
              meta={[
                `From ${last.fromName ?? last.fromAddress ?? 'unknown sender'}`,
                forwardedSenderNote(last),
              ]
                .filter(Boolean)
                .join(' · ')}
              age={`${shortDate(last.createdAt, tz)} · ${clockTime(last.createdAt, tz)} · ${agoLabel(last.createdAt, now)}`}
            />
          </div>
        ) : (
          <p className="meta">Nothing yet. Forward one email to {view.address} to try it.</p>
        )}
      </SettingsSection>
    </SettingsFrame>
  );
}
