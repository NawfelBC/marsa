import { liveRepo } from '@marsa/db';
import { IconButton, TOP_ICON_PROPS } from '@marsa/ui';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { Metadata } from 'next';
import { LiveRefresh } from '../../_components/live-refresh';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { HistorySection } from '../../_components/history';
import { AppScreen } from '../../_shell/screen';
import { ApprovalDetail } from '../_components/detail';
import { DepartmentFilter, QueueList } from '../_components/queue';
import { ApprovalKeys } from '../_components/workbench';
import { loadDetail, loadQueue, queueHref } from '../_lib/load';
import { SUB } from '../_lib/copy';

export const metadata: Metadata = { title: 'Approval' };

// One approval (02 §2.5.2): on desktop the queue stays beside it; on a phone it is its own screen,
// "Approval 1 of 7", with the decision in a sticky bar.
export default async function ApprovalPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ dept?: string }>;
}) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const { dept } = await searchParams;
  const queue = await loadQueue(dept);
  const detail = await loadDetail(queue, id);
  if (!detail) notFound();
  const { position, prev, next, approval, quote } = detail;
  const mobileTitle = quote ? `Quote ${quote.number}` : detail.crewTitle;
  // B280: the list follows the live stream.
  const after = await liveRepo.lastEventId(queue.scope);
  return (
    <>
      <LiveRefresh after={after} />
      <AppScreen
        active="approvals"
        mainClassName="flush fit"
        desktop={
          <>
            <header className="ap-page-head">
              <div className="page-head-text" style={{ gap: 2 }}>
                <h1 className="h1 sm">Approvals</h1>
                <span className="meta">{SUB}</span>
              </div>
              <DepartmentFilter queue={queue} variant="desktop" />
            </header>
            <div className="aq-split">
              <QueueList queue={queue} selectedId={approval.id} />
              <div className="ap-pane">
                <ApprovalDetail detail={detail} queue={queue} variant="desktop" />
                <HistorySection
                  scope={queue.scope}
                  subjectType="approval"
                  subjectIds={[approval.id]}
                  timeZone={queue.tenant.timezone}
                  variant="desktop"
                />
              </div>
            </div>
            <ApprovalKeys
              prevHref={prev ? queueHref(queue.dept, prev.id) : null}
              nextHref={next ? queueHref(queue.dept, next.id) : null}
            />
          </>
        }
        mobile={{
          title: mobileTitle,
          subtitle: position >= 0 ? `${position + 1} of ${queue.visible.length}` : undefined,
          back: { href: queueHref(queue.dept), label: 'Back to approvals' },
          actions: (
            <>
              <IconButton
                touch
                label="Previous approval"
                href={prev ? queueHref(queue.dept, prev.id) : undefined}
                disabled={!prev}
                icon={<ChevronUp {...TOP_ICON_PROPS} />}
              />
              <IconButton
                touch
                label="Next approval"
                href={next ? queueHref(queue.dept, next.id) : undefined}
                disabled={!next}
                icon={<ChevronDown {...TOP_ICON_PROPS} />}
              />
            </>
          ),
          body: (
            <>
              {/* The top bar's title is not a heading: the page's h1 for screen readers. */}
              <h1 className="sr-only">Approvals</h1>
              <ApprovalDetail detail={detail} queue={queue} variant="mobile" />
              <HistorySection
                scope={queue.scope}
                subjectType="approval"
                subjectIds={[approval.id]}
                timeZone={queue.tenant.timezone}
                variant="mobile"
              />
            </>
          ),
        }}
      />
    </>
  );
}
