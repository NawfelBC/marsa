import { MobileIconButton, PageHead } from '@marsa/ui';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { HistorySection } from '../../_components/history';
import { AppScreen } from '../../_shell/screen';
import { ApprovalDetail } from '../_components/detail';
import { DepartmentFilter, QueueList } from '../_components/queue';
import { ApprovalKeys } from '../_components/workbench';
import { loadDetail, loadQueue, queueHref } from '../_lib/load';
import { headline, SUB } from '../_lib/copy';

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
  const kindLine = quote ? `Quote ${quote.number} · ${detail.crewTitle}` : detail.crewTitle;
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
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
            <QueueList queue={queue} selectedId={approval.id} />
            <ApprovalDetail detail={detail} queue={queue} variant="desktop" />
          </div>
          <HistorySection
            scope={queue.scope}
            subjectType="approval"
            subjectIds={[approval.id]}
            timeZone={queue.tenant.timezone}
            variant="desktop"
          />
          <ApprovalKeys
            prevHref={prev ? queueHref(queue.dept, prev.id) : null}
            nextHref={next ? queueHref(queue.dept, next.id) : null}
          />
        </>
      }
      mobile={{
        title: position >= 0 ? `Approval ${position + 1} of ${queue.visible.length}` : 'Approval',
        subtitle: kindLine,
        back: { href: queueHref(queue.dept), label: 'Back to approvals' },
        actions: (
          <>
            <MobileIconButton
              label="Previous approval"
              href={prev ? queueHref(queue.dept, prev.id) : undefined}
              icon={<ChevronUp size={20} aria-hidden="true" />}
            />
            <MobileIconButton
              label="Next approval"
              href={next ? queueHref(queue.dept, next.id) : undefined}
              icon={<ChevronDown size={20} aria-hidden="true" />}
            />
          </>
        ),
        body: (
          <>
            {/* The top bar's title is not a heading: the page's h1 for screen readers. */}
            <h1 className="m-sr">{headline(queue.decidableCount)}</h1>
            <DepartmentFilter queue={queue} variant="mobile" />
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
  );
}
