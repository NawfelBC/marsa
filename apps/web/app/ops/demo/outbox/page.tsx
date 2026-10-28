import { demoAdminRepo, forTenant, messagesRepo, opsRepo, systemContext } from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import { Card, CardHeader, Chip, DataTable, EmptyState, PageHead } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { z } from 'zod';
import { db } from '@/lib/server';
import { opsContext, param, type SearchParams } from '../../_lib/context';
import { pickDemoTenant } from '../../_lib/demo';
import { opsTime, shortTrace } from '../../_lib/format';

export const metadata: Metadata = { title: 'Demo outbox' };

// The demo outbox (09 §3.7): everything the demo tenant "sent" through the demo adapters, with the
// approval behind each message. A message opens in a plain email frame to show the audience what the
// customer received.

export default async function DemoOutboxPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { op, tenantId } = await opsContext(sp);
  const tenant = pickDemoTenant(await opsRepo.listTenantsForOps(op), tenantId);
  if (!tenant) {
    return (
      <>
        <PageHead eyebrow="Demo" title="Outbox" />
        <Card>
          <EmptyState title="No demo tenant">Run the seed to create the demo tenant.</EmptyState>
        </Card>
      </>
    );
  }
  const scope = forTenant(db(), systemContext(tenant.id, currentTraceId()));
  // "Clear demo outbox" (09 §3.4) hides what was sent before it; nothing is deleted.
  const { outboxClearedAt } = await demoAdminRepo.demoControlState(op, tenant.id);
  const messages = await messagesRepo.outbox(scope, 100, outboxClearedAt);
  const selectedId = param(sp, 'm');
  const selected =
    (selectedId && z.uuid().safeParse(selectedId).success
      ? messages.find((m) => m.id === selectedId)
      : null) ??
    messages[0] ??
    null;
  return (
    <>
      <PageHead
        eyebrow={`Demo · ${tenant.name}`}
        title="Outbox"
        sub="What the demo tenant sent after a person approved it. Nothing here left the building."
      />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
        <Card as="section" aria-label="Sent messages" style={{ flex: '1 1 420px', minWidth: 0 }}>
          <DataTable
            caption="Sent messages"
            rows={messages}
            rowKey={(m) => m.id}
            selectedKey={selected?.id}
            empty="Nothing sent yet. Approve a draft in the demo tenant to see it here."
            columns={[
              {
                key: 'time',
                header: 'Sent',
                mono: true,
                render: (m) => (
                  <a href={`/ops/demo/outbox?tenant=${tenant.id}&m=${m.id}`}>{opsTime(m.sentAt)}</a>
                ),
              },
              {
                key: 'channel',
                header: 'Channel',
                render: (m) => <Chip tone="muted">{m.channel === 'email' ? 'Email' : 'WhatsApp'}</Chip>,
              },
              { key: 'to', header: 'To', render: (m) => m.to.join(', ') },
              {
                key: 'subject',
                header: 'Subject',
                // One line ending in an ellipsis; dir="auto" keeps an Arabic subject with Latin
                // names in reading order.
                render: (m) => {
                  const text = m.subject ?? m.bodyText?.slice(0, 120) ?? '';
                  return (
                    <span className="m-clip" dir="auto" title={text}>
                      {text}
                    </span>
                  );
                },
              },
            ]}
          />
        </Card>
        {selected ? (
          <Card as="section" aria-label="Message as received" style={{ flex: '1 1 460px', minWidth: 0 }}>
            <CardHeader
              title={selected.subject ?? 'WhatsApp message'}
              subtitle={
                selected.approvalTitle ? (
                  <>
                    Approved: {selected.approvalTitle}
                    {selected.traceId ? (
                      <>
                        {' '}
                        · trace{' '}
                        <a className="m-mono" href={`/ops/traces/${selected.traceId}`}>
                          {shortTrace(selected.traceId)}
                        </a>
                      </>
                    ) : null}
                  </>
                ) : undefined
              }
            />
            <dl className="m-fields" style={{ margin: '0 0 12px' }}>
              <div className="m-field">
                <dt className="m-field-label">From</dt>
                <dd className="m-field-value" style={{ margin: 0 }}>
                  {selected.fromAddress ?? '—'}
                </dd>
              </div>
              <div className="m-field">
                <dt className="m-field-label">To</dt>
                <dd className="m-field-value" style={{ margin: 0 }}>
                  {selected.to.join(', ')}
                </dd>
              </div>
              {selected.cc.length ? (
                <div className="m-field">
                  <dt className="m-field-label">Cc</dt>
                  <dd className="m-field-value" style={{ margin: 0 }}>
                    {selected.cc.join(', ')}
                  </dd>
                </div>
              ) : null}
              <div className="m-field">
                <dt className="m-field-label">Sent</dt>
                <dd className="m-field-value" style={{ margin: 0 }}>
                  {opsTime(selected.sentAt)}
                </dd>
              </div>
            </dl>
            <div
              className="m-inset"
              style={{ whiteSpace: 'pre-line', lineHeight: 1.7, fontSize: 14, padding: 16 }}
              dir="auto"
            >
              {selected.bodyText}
            </div>
          </Card>
        ) : null}
      </div>
    </>
  );
}
