import { tenantsRepo, liveRepo } from '@marsa/db';
import { EmptyState } from '@marsa/ui';
import { CircleCheck } from 'lucide-react';
import type { Metadata } from 'next';
import { LiveRefresh } from '../_components/live-refresh';
import { notFound } from 'next/navigation';
import { AppScreen } from '../_shell/screen';
import { BulkChases } from './_components/bulk-chases';
import { ApprovalDetail } from './_components/detail';
import { DepartmentFilter, QueueItems, QueueList } from './_components/queue';
import { ApprovalKeys } from './_components/workbench';
import { SUB } from './_lib/copy';
import { loadDetail, loadQueue, queueHref } from './_lib/load';

export const metadata: Metadata = { title: 'Approvals' };

// The approval queue (02 §2.5): on desktop the queue with the first item open beside it; on a phone the
// list, each item opening its own screen.

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<{ dept?: string }> }) {
  const { dept } = await searchParams;
  const queue = await loadQueue(dept);
  const first = queue.visible[0] ?? null;
  // Nothing waiting in any team: the team filter and an empty queue column would describe nothing.
  const nothingWaiting = queue.counts.all === 0;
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
  // B280: the list follows the live stream.
  const after = await liveRepo.lastEventId(queue.scope);
  return (
    <>
      <LiveRefresh after={after} pin={first ? queueHref(queue.dept, first.id) : null} />
      <AppScreen
        active="approvals"
        mainClassName="flush fit"
        desktop={
          <>
            <header className="ap-page-head">
              <div className="page-head-text">
                <h1 className="h1 sm">Approvals</h1>
                <span className="meta">{SUB}</span>
              </div>
              {nothingWaiting ? null : <DepartmentFilter queue={queue} variant="desktop" />}
            </header>
            <div className="aq-split">
              {nothingWaiting ? null : <QueueList queue={queue} selectedId={first?.id ?? null} />}
              <div className="ap-pane">
                {bulk}
                {detail ? (
                  <ApprovalDetail detail={detail} queue={queue} variant="desktop" />
                ) : (
                  <EmptyState
                    icon={<CircleCheck size={18} strokeWidth={1.8} aria-hidden />}
                    tone="ok"
                    title="All caught up"
                  >
                    Nothing is waiting for your decision. New drafts appear here the moment the crew finishes
                    them.
                  </EmptyState>
                )}
              </div>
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
          subtitle: queue.decidableCount > 0 ? `${queue.decidableCount} waiting` : undefined,
          dense: true,
          body: (
            <>
              <h1 className="sr-only">Approvals</h1>
              {nothingWaiting ? null : <DepartmentFilter queue={queue} variant="mobile" />}
              <p className="meta" style={{ margin: 0 }}>
                {SUB}
              </p>
              {bulk}
              <QueueItems queue={queue} />
            </>
          ),
        }}
      />
    </>
  );
}
