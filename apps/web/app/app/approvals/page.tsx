import { tenantsRepo } from '@marsa/db';
import { EmptyState, MobileHello, PageHead } from '@marsa/ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppScreen } from '../_shell/screen';
import { BulkChases } from './_components/bulk-chases';
import { ApprovalDetail } from './_components/detail';
import { DepartmentFilter, QueueItems, QueueList } from './_components/queue';
import { ApprovalKeys } from './_components/workbench';
import { headline, SUB } from './_lib/copy';
import { loadDetail, loadQueue, queueHref } from './_lib/load';

export const metadata: Metadata = { title: 'Approvals' };

// The approval queue (02 §2.5): on desktop the queue with the first item open beside it; on a phone the
// list, each item opening its own screen.

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<{ dept?: string }> }) {
  const { dept } = await searchParams;
  const queue = await loadQueue(dept);
  const first = queue.visible[0] ?? null;
  const detail = first ? await loadDetail(queue, first.id) : null;
  if (first && !detail) notFound();
  // Routine chases approved together when the tenant allows it (02 §2.5.3); two or more make it worth it.
  // Not for a draft-only Shipment Controller: its chases are copied by hand, one by one.
  const chases =
    queue.rules.approvals.bulkApproveKinds.includes('send_chase') &&
    (await tenantsRepo.crewMode(queue.scope, 'shipment_controller')) === 'normal'
      ? queue.visible.filter((a) => a.kind === 'send_chase' && a.status === 'pending' && a.decidable)
      : [];
  const bulk =
    chases.length >= 2 ? (
      <BulkChases
        chases={chases.map((c) => ({ id: c.id, title: c.title, summary: c.summary }))}
        actingAs={queue.user.operator ? queue.user.name : null}
      />
    ) : null;
  return (
    <AppScreen
      active="approvals"
      desktop={
        <>
          <PageHead
            eyebrow="Approvals"
            title={headline(queue.decidableCount)}
            sub={SUB}
            actions={<DepartmentFilter queue={queue} variant="desktop" />}
          />
          {bulk}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
            <QueueList queue={queue} selectedId={first?.id ?? null} />
            {detail ? (
              <ApprovalDetail detail={detail} queue={queue} variant="desktop" />
            ) : (
              <div style={{ flex: '999 1 560px' }}>
                <EmptyState title="All clear">
                  When the crew prepares something, it waits here for you.
                </EmptyState>
              </div>
            )}
          </div>
          {detail ? (
            <ApprovalKeys
              prevHref={null}
              nextHref={detail.next ? queueHref(queue.dept, detail.next.id) : null}
            />
          ) : null}
        </>
      }
      mobile={{
        title: 'Approvals',
        subtitle: `${queue.decidableCount} waiting`,
        body: (
          <>
            <MobileHello title={headline(queue.decidableCount)} sub={SUB} />
            <DepartmentFilter queue={queue} variant="mobile" />
            {bulk}
            <QueueItems queue={queue} />
          </>
        ),
      }}
    />
  );
}
