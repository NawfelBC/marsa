import { isRoleInPackage } from '@marsa/core/crew';
import { clockTime, shortDate } from '@marsa/core/metrics';
import { canWorkTenders } from '@marsa/core/roles';
import { inboxRepo, tenantsRepo } from '@marsa/db';
import { sanitizeEmailHtml } from '@marsa/integrations';
import { Card, CardHeader, Chip, PageHead, Stack } from '@marsa/ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../../_shell/screen';
import { StartTenderButton } from '../../tenders/forms';
import { DismissEmailButton, LinkEmailForm, RetryEmailButton } from './forms';

export const metadata: Metadata = { title: 'Email' };

// One inbound email (02 §3.1): what it says, its files, and where the Operations Coordinator put it,
// with link, relink and "not about a shipment". Not designed: built from the kit.

const CLASSIFICATION: Record<string, string> = {
  quote_request: 'Quote request',
  booking: 'Booking',
  shipment_update: 'Shipment update',
  document_submission: 'Documents',
  supplier_invoice: 'Supplier invoice',
  rate_reply: 'Rate reply',
  customer_query: 'Customer question',
  complaint: 'Complaint',
  payment: 'Payment',
  internal: 'Internal',
  marketing: 'Marketing',
  other: 'Unsure',
};

const METHOD: Record<string, string> = {
  reference_match: 'by its reference',
  thread: 'by its thread',
  ai: 'by the crew',
  manual: 'by a person',
};

const IGNORED: Record<string, string> = {
  auto_reply: 'automatic reply',
  sent_by_marsa: 'sent by Marsa',
  newsletter: 'newsletter',
  ignored_sender: 'sender on the ignore list',
};

export default async function EmailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ linked?: string }>;
}) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const { scope, user } = await requireAppUser(`/app/inbox/${id}`);
  const [m, now, query, tenant] = await Promise.all([
    inboxRepo.messageDetail(scope, id),
    businessNow(scope),
    searchParams,
    tenantsRepo.getTenant(scope),
  ]);
  if (!m) notFound();
  const timeZone = tenant.timezone;
  const tenders = isRoleInPackage('tender_analyst', tenant.package) && canWorkTenders(user);
  const candidates = await inboxRepo.linkCandidates(scope, {
    organizationId: m.organizationId,
    since: new Date(now.getTime() - 90 * 86_400_000),
  });
  const inReview =
    m.status === 'needs_review' ||
    m.status === 'failed' ||
    (m.status === 'new' && m.processingError !== null);
  const waiting = m.status === 'new' && m.processingError !== null;
  const html = sanitizeEmailHtml(m.bodyHtmlSanitized);
  const received = m.receivedAt
    ? `${shortDate(m.receivedAt, timeZone)}, ${clockTime(m.receivedAt, timeZone)}`
    : '';
  const placement = m.shipmentRef ? (
    <Chip tone="ok" dot>
      Linked to {m.shipmentRef} {m.linkMethod ? METHOD[m.linkMethod] : ''}
    </Chip>
  ) : m.status === 'ignored' ? (
    <Chip tone="muted">Ignored: {IGNORED[m.ignoredReason ?? ''] ?? m.ignoredReason}</Chip>
  ) : waiting ? (
    <Chip tone="muted" dot>
      Waiting for AI
    </Chip>
  ) : inReview ? (
    <Chip tone="warn" dot>
      Needs a person
    </Chip>
  ) : (
    <Chip tone="muted">Not linked to a shipment</Chip>
  );

  return (
    <AppScreen
      active={null}
      mobile={{
        title: 'Email',
        subtitle: 'Operations Coordinator',
        back: { href: '/app/inbox', label: 'Back' },
      }}
      shared={
        <>
          <PageHead
            eyebrow="Operations Coordinator"
            title={m.subject?.trim() || '(no subject)'}
            sub={`From ${m.fromName ? `${m.fromName} <${m.fromAddress ?? ''}>` : (m.fromAddress ?? 'unknown sender')}${m.organizationName ? ` · ${m.organizationName}` : ''} · ${received}`}
          />
          <div className="m-cluster" style={{ gap: 8 }}>
            {placement}
            {m.classification ? (
              <Chip tone="muted">{CLASSIFICATION[m.classification] ?? m.classification}</Chip>
            ) : null}
            {query.linked ? (
              <Chip tone="ok" role="status">
                Linked. The crew will remember this for {m.organizationName ?? 'this sender'}.
              </Chip>
            ) : null}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
            <div
              style={{ flex: '3 1 420px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}
            >
              {m.summary ? (
                <Card as="section" aria-label="Summary">
                  <Stack gap={6}>
                    <span className="m-label">Operations Coordinator&apos;s summary</span>
                    <p style={{ margin: 0 }}>{m.summary}</p>
                  </Stack>
                </Card>
              ) : null}
              <Card as="section" aria-label="Email">
                <Stack gap={10}>
                  <span className="m-meta">
                    To {m.to.join(', ')}
                    {m.cc.length ? ` · Cc ${m.cc.join(', ')}` : ''}
                  </span>
                  {html ? (
                    // Sanitised at ingestion and again here: a small formatting allowlist, no scripts or remote images.
                    <div
                      dir="auto"
                      style={{ fontSize: 14, lineHeight: 1.7, overflowWrap: 'anywhere' }}
                      dangerouslySetInnerHTML={{ __html: html }}
                    />
                  ) : (
                    <p
                      dir="auto"
                      style={{ margin: 0, fontSize: 14, lineHeight: 1.7, whiteSpace: 'pre-line' }}
                    >
                      {m.bodyText ?? ''}
                    </p>
                  )}
                </Stack>
              </Card>
              {m.ingestNotes.length > 0 ? (
                <Card as="section" aria-label="Not stored">
                  <Stack gap={6}>
                    <span className="m-label">Not stored</span>
                    {m.ingestNotes.map((n) => (
                      <p key={n} className="m-desc" style={{ margin: 0 }}>
                        {n}
                      </p>
                    ))}
                  </Stack>
                </Card>
              ) : null}
              {m.attachments.length > 0 ? (
                <Card as="section" aria-label="Attachments">
                  <Stack gap={8}>
                    <CardHeader
                      title={`${m.attachments.length} ${m.attachments.length === 1 ? 'attachment' : 'attachments'}`}
                      titleAs="h3"
                    />
                    {m.attachments.map((a) => (
                      <div
                        key={a.id}
                        className="m-cluster"
                        style={{ gap: 10, justifyContent: 'space-between' }}
                      >
                        <a
                          href={`/api/files/${a.id}`}
                          className="m-cluster"
                          style={{ gap: 8, color: 'inherit' }}
                        >
                          <span>{a.filename}</span>
                          <span className="m-meta">{Math.max(1, Math.round(a.sizeBytes / 1024))} KB</span>
                        </a>
                        {/* A spreadsheet may be a customer's tender (02 §3.12): one click prices it. */}
                        {tenders && /\.xlsx$/i.test(a.filename) ? (
                          <StartTenderButton
                            messageId={m.id}
                            fileId={a.id}
                            actingAs={user.operator ? user.name : null}
                          />
                        ) : null}
                      </div>
                    ))}
                  </Stack>
                </Card>
              ) : null}
            </div>
            <aside
              aria-label="Shipment"
              style={{ flex: '2 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}
            >
              <Card as="section" aria-label="Which shipment">
                <Stack gap={12}>
                  <CardHeader
                    title={m.shipmentRef ? 'Linked shipment' : 'Which shipment is this about?'}
                    titleAs="h3"
                    subtitle={
                      m.shipmentRef ? (
                        <a href={`/app/shipments/${m.shipmentRef}`} className="m-mono">
                          {m.shipmentRef}
                        </a>
                      ) : (
                        'Your choice teaches the crew for this sender.'
                      )
                    }
                  />
                  <LinkEmailForm
                    id={m.id}
                    current={m.shipmentId}
                    refPrefix={tenant.refPrefix}
                    candidates={candidates.map((c) => ({
                      id: c.shipmentId,
                      ref: c.ref,
                      detail: [c.customer, [c.originName, c.destinationName].filter(Boolean).join(' → ')]
                        .filter(Boolean)
                        .join(' · '),
                    }))}
                  />
                  {inReview ? (
                    <div className="m-cluster" style={{ gap: 8 }}>
                      <DismissEmailButton id={m.id} />
                      {waiting ? <RetryEmailButton id={m.id} /> : null}
                    </div>
                  ) : null}
                  {waiting ? <p className="m-desc">{m.processingError}</p> : null}
                  {user.operator ? (
                    <p className="m-desc">You are sorting this email as {user.name}.</p>
                  ) : null}
                </Stack>
              </Card>
            </aside>
          </div>
        </>
      }
    />
  );
}
