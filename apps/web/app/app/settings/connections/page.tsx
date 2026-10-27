import { agoLabel } from '@marsa/core/metrics';
import { canManageTeam } from '@marsa/core/roles';
import { mailSyncRepo, tenantsRepo } from '@marsa/db';
import { Button, Card, CardHeader, Chip, DataTable, IconTile, ListRow, PageHead, Stack } from '@marsa/ui';
import { BookOpen, Forward, Mail, MessageCircle, Truck } from 'lucide-react';
import type { Metadata } from 'next';
import { businessNow, env } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../../_shell/screen';
import { AddMailboxForm, MailboxToggle } from './forms';

export const metadata: Metadata = { title: 'Connections' };

// Settings › Connections (02 §2.11 `connections`; the M5 part: Microsoft 365 and its mailboxes). The
// other cards show their status; connecting them arrives with their milestones (WhatsApp M10, Zoho M9,
// TMS M9). The full Settings screen is M12.

const PURPOSE_LABELS: Record<string, string> = {
  quotes: 'Quotes',
  operations: 'Operations',
  accounts: 'Accounts',
  general: 'General',
};

const NOTICES: Record<string, { tone: 'ok' | 'crit' | 'warn'; text: string }> = {
  microsoft: { tone: 'ok', text: 'Microsoft 365 is connected. Add the mailboxes the crew should read.' },
  declined: {
    tone: 'warn',
    text: 'Microsoft 365 was not connected: the administrator did not grant access.',
  },
  state: { tone: 'crit', text: 'That sign-in link expired or was opened in another browser. Try again.' },
  not_configured: {
    tone: 'warn',
    text: 'Microsoft 365 is not set up on this server yet. Your operator will turn it on.',
  },
  owner_only: { tone: 'warn', text: 'Only the owner can change connections.' },
  signin: { tone: 'crit', text: 'Microsoft did not confirm the sign-in. Try again.' },
  taken: {
    tone: 'crit',
    text: 'This Microsoft 365 directory is already connected to another Marsa account. Contact your operator.',
  },
  domains: {
    tone: 'warn',
    text: 'Microsoft 365 is connected, but its domains could not be read yet. Reconnect in a minute to add mailboxes.',
  },
};

function statusChip(status: string | undefined) {
  if (status === 'connected')
    return (
      <Chip tone="ok" dot>
        Connected
      </Chip>
    );
  if (status === 'error')
    return (
      <Chip tone="crit" dot>
        Needs reconnect
      </Chip>
    );
  return <Chip tone="muted">Not connected</Chip>;
}

/** "+971 4 ··· 2210": the country code and area kept, the middle hidden (mockup). */
function maskPhone(phone: unknown): string | null {
  if (typeof phone !== 'string') return null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 8) return null;
  const last = digits.slice(-4);
  if (digits.startsWith('971')) {
    const rest = digits.slice(3);
    return `+971 ${rest.slice(0, rest.startsWith('5') ? 2 : 1)} ··· ${last}`;
  }
  return `+${digits.slice(0, 3)} ··· ${last}`;
}

const PURPOSE_ORDER = ['quotes', 'accounts', 'operations', 'general'];

/** "quotes@, accounts@ and ops@". */
function naturalList(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

export default async function ConnectionsPage({
  searchParams,
}: {
  searchParams: Promise<{ connected?: string; error?: string }>;
}) {
  const { user, scope } = await requireAppUser('/app/settings/connections');
  const owner = canManageTeam(user);
  const [mail, all, now, params] = await Promise.all([
    mailSyncRepo.listMailConnections(scope),
    tenantsRepo.listConnections(scope),
    businessNow(scope),
    searchParams,
  ]);
  const notice = NOTICES[params.connected ?? params.error ?? ''];
  const microsoft = mail.find((c) => c.kind === 'outlook') ?? mail.find((c) => c.kind === 'demo_email');
  const isDemo = microsoft?.kind === 'demo_email';
  const whatsapp = all.find((c) => c.kind === 'whatsapp') ?? all.find((c) => c.kind === 'whatsapp_simulator');
  const zoho = all.find((c) => c.kind === 'zoho_books');
  const tms = all.find((c) => c.kind === 'tms_mock' || c.kind === 'tms_export');
  const forwarding = all.find((c) => c.kind === 'forwarding' && c.status === 'connected');
  const forwardingAddress = typeof forwarding?.config.address === 'string' ? forwarding.config.address : null;
  const mailboxes = microsoft?.mailboxes ?? [];
  const localParts = mailboxes
    .filter((m) => m.isActive)
    .sort((x, y) => PURPOSE_ORDER.indexOf(x.purpose) - PURPOSE_ORDER.indexOf(y.purpose))
    .map((m) => `${m.address.split('@')[0]}@`);
  const msConfigured = Boolean(env().MS_CLIENT_ID);
  const connectLabel = microsoft?.kind === 'outlook' ? 'Reconnect Microsoft 365' : 'Connect Microsoft 365';

  const cards = (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 10 }}>
      <ListRow
        tile={
          <IconTile>
            <Mail size={17} strokeWidth={1.8} aria-hidden="true" />
          </IconTile>
        }
        title="Microsoft 365"
        desc={localParts.length ? `${naturalList(localParts)} mailboxes` : 'No mailbox yet'}
        actions={statusChip(microsoft?.status)}
      />
      {forwardingAddress ? (
        <ListRow
          tile={
            <IconTile>
              <Forward size={17} strokeWidth={1.8} aria-hidden="true" />
            </IconTile>
          }
          title="Email forwarding"
          desc={<a href="/app/settings/email">{forwardingAddress}</a>}
          actions={statusChip(forwarding?.status)}
        />
      ) : null}
      <ListRow
        tile={
          <IconTile>
            <MessageCircle size={17} strokeWidth={1.8} aria-hidden="true" />
          </IconTile>
        }
        title="WhatsApp Business"
        desc={maskPhone(whatsapp?.config.phoneNumber) ?? 'Your Marsa operator connects your business number'}
        actions={statusChip(whatsapp?.status)}
      />
      <ListRow
        tile={
          <IconTile>
            <BookOpen size={17} strokeWidth={1.8} aria-hidden="true" />
          </IconTile>
        }
        title="Zoho Books"
        desc={typeof zoho?.config.purpose === 'string' ? zoho.config.purpose : 'posting approved invoices'}
        actions={statusChip(zoho?.status)}
      />
      <ListRow
        tile={
          <IconTile>
            <Truck size={17} strokeWidth={1.8} aria-hidden="true" />
          </IconTile>
        }
        title="CargoWise"
        desc={typeof tms?.config.note === 'string' ? tms.config.note : 'needs the eAdaptor module'}
        actions={
          tms?.status === 'connected' ? (
            statusChip('connected')
          ) : (
            <Button size="sm" disabled disabledReason="Your operator connects CargoWise with you.">
              Connect
            </Button>
          )
        }
      />
    </div>
  );

  return (
    <AppScreen
      active={null}
      mobile={{
        title: 'Connections',
        subtitle: 'Rules and settings',
        back: { href: '/app/more', label: 'Back' },
      }}
      shared={
        <>
          <PageHead
            eyebrow="Rules and settings"
            title="Connections"
            sub="Your mailboxes, WhatsApp Business, accounting and TMS. Marsa reads what you connect here and sends nothing without your approval."
          />
          {notice ? (
            <p role="status">
              <Chip tone={notice.tone} dot>
                {notice.text}
              </Chip>
            </p>
          ) : null}
          <Card as="section" aria-label="Connections">
            <Stack gap={14}>
              <CardHeader title="Connections" />
              {cards}
            </Stack>
          </Card>
          <Card as="section" aria-label="Mailboxes">
            <Stack gap={14}>
              <CardHeader
                title="Mailboxes"
                subtitle={
                  isDemo
                    ? 'Demo mailboxes: scenarios deliver their emails here.'
                    : 'The Operations Coordinator reads these every 2 minutes, and at once when Microsoft notifies it.'
                }
                action={
                  // A forwarding pilot on a server without Microsoft 365 has nothing to press here.
                  owner && !isDemo && (msConfigured || !forwardingAddress) ? (
                    <Button
                      href={msConfigured ? '/api/connect/microsoft/start' : undefined}
                      variant={microsoft ? 'secondary' : 'primary'}
                      disabled={!msConfigured}
                      disabledReason="Microsoft 365 is not set up on this server yet."
                    >
                      {connectLabel}
                    </Button>
                  ) : null
                }
              />
              {microsoft?.status === 'error' && microsoft.lastError ? (
                <p className="m-field-error" role="alert">
                  {microsoft.lastError}. Nothing is lost: reading resumes where it stopped once reconnected.
                </p>
              ) : null}
              {mailboxes.length > 0 ? (
                <DataTable
                  caption="Mailboxes"
                  rows={mailboxes}
                  rowKey={(m) => m.id}
                  columns={[
                    { key: 'address', header: 'Mailbox', mono: true, render: (m) => m.address },
                    { key: 'purpose', header: 'For', render: (m) => PURPOSE_LABELS[m.purpose] ?? m.purpose },
                    {
                      key: 'status',
                      header: 'Status',
                      render: (m) =>
                        !m.isActive ? (
                          <Chip tone="muted">Paused</Chip>
                        ) : m.lastError ? (
                          <Chip tone="crit" dot title={m.lastError}>
                            Problem
                          </Chip>
                        ) : (
                          <Chip tone="ok" dot>
                            Reading
                          </Chip>
                        ),
                    },
                    {
                      key: 'checked',
                      header: 'Last checked',
                      render: (m) => {
                        const at = m.lastSyncAt ?? (isDemo ? microsoft?.lastSyncAt : null);
                        return at ? agoLabel(at, now) : '—';
                      },
                    },
                    ...(owner && !isDemo
                      ? [
                          {
                            key: 'actions',
                            header: <span className="m-sr">Actions</span>,
                            align: 'right' as const,
                            render: (m: (typeof mailboxes)[number]) => (
                              <MailboxToggle id={m.id} active={m.isActive} address={m.address} />
                            ),
                          },
                        ]
                      : []),
                  ]}
                />
              ) : (
                <p className="m-desc">
                  {microsoft ? (
                    'Add the shared mailboxes the crew should read, like quotes@ and accounts@.'
                  ) : forwardingAddress ? (
                    <>
                      Your email reaches the crew when your team forwards it to {forwardingAddress}. Who may
                      forward is in <a href="/app/settings/email">Settings › Email</a>.
                    </>
                  ) : (
                    'Connect Microsoft 365 to let the Operations Coordinator sort your email.'
                  )}
                </p>
              )}
              {owner && microsoft?.kind === 'outlook' ? <AddMailboxForm /> : null}
            </Stack>
          </Card>
        </>
      }
    />
  );
}
