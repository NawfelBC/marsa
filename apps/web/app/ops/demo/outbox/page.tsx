import { demoAdminRepo, forTenant, messagesRepo, opsRepo, systemContext } from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import { Breadcrumbs, DataTable, EmptyState, Panel, Section } from '@marsa/ui';
import type { Metadata } from 'next';
import { z } from 'zod';
import { db } from '@/lib/server';
import { OpsHead } from '../../_components/ops-head';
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
        <OpsHead title="Outbox" />
        <Panel padded>
          <EmptyState title="No demo tenant">Run the seed to create the demo tenant.</EmptyState>
        </Panel>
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
      <OpsHead
        stacked
        above={
          <Breadcrumbs
            items={[{ label: 'Demo', href: `/ops/demo?tenant=${tenant.id}` }, { label: 'Outbox' }]}
          />
        }
        title="Outbox"
        meta={`${tenant.name} · what the demo tenant sent after a person approved it. Nothing here left the building.`}
      />
      <div className="ops-cols">
        <Section title="Sent messages" className="ops-col-main">
          <Panel>
            <DataTable
              caption="Sent messages"
              rows={messages}
              rowKey={(m) => m.id}
              selectedKey={selected?.id}
              rowHref={(m) => `/ops/demo/outbox?tenant=${tenant.id}&m=${m.id}`}
              empty="Nothing sent yet. Approve a draft in the demo tenant to see it here."
              columns={[
                { key: 'time', header: 'Sent', render: (m) => opsTime(m.sentAt) },
                {
                  key: 'channel',
                  header: 'Channel',
                  render: (m) => (m.channel === 'email' ? 'Email' : 'WhatsApp'),
                },
                { key: 'to', header: 'To', render: (m) => m.to.join(', ') },
                {
                  key: 'subject',
                  header: 'Subject',
                  // One line ending in an ellipsis; dir="auto" keeps an Arabic subject with Latin names in
                  // reading order.
                  render: (m) => {
                    const text = m.subject ?? m.bodyText?.slice(0, 120) ?? '';
                    return (
                      <span className="ops-clip" dir="auto" title={text}>
                        {text}
                      </span>
                    );
                  },
                },
              ]}
            />
          </Panel>
        </Section>
        {selected ? (
          <section className="ops-col-side ops-received" aria-label="Message as received">
            <Panel>
              <div className="ops-received-head">
                <h2 className="h2" dir="auto">
                  {selected.subject ?? 'WhatsApp message'}
                </h2>
                {selected.approvalTitle ? (
                  <span className="meta">
                    Approved: {selected.approvalTitle}
                    {selected.traceId ? (
                      <>
                        {' '}
                        · trace{' '}
                        <a className="lnk mono" href={`/ops/traces/${selected.traceId}`}>
                          {shortTrace(selected.traceId)}
                        </a>
                      </>
                    ) : null}
                  </span>
                ) : null}
              </div>
              <dl className="kv left ops-received-kv">
                <dt>From</dt>
                <dd>{selected.fromAddress ?? '—'}</dd>
                <dt>To</dt>
                <dd>{selected.to.join(', ')}</dd>
                {selected.cc.length ? (
                  <>
                    <dt>Cc</dt>
                    <dd>{selected.cc.join(', ')}</dd>
                  </>
                ) : null}
                <dt>Sent</dt>
                <dd>{opsTime(selected.sentAt)}</dd>
              </dl>
              <p className="ops-prose ops-received-body" dir="auto">
                {selected.bodyText}
              </p>
            </Panel>
          </section>
        ) : null}
      </div>
    </>
  );
}
