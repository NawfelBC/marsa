import { CREW } from '@marsa/core/crew';
import { agoLabel } from '@marsa/core/metrics';
import { Breadcrumbs, Card, CardHeader, EmptyState, Inset, MobileCard, PageHead, Stack } from '@marsa/ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { appNow } from '@/lib/server';
import { shellData } from '../../_shell/data';
import { AppScreen } from '../../_shell/screen';

export const metadata: Metadata = { title: 'Approval' };

// Read-only until the approvals engine (M4): what the crew prepared, without the decision buttons.
export default async function ApprovalPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const { pending } = await shellData();
  const approval = pending.find((a) => a.id === id);
  if (!approval) notFound();
  const now = appNow();
  const body = typeof approval.payload.body === 'string' ? approval.payload.body : null;
  const meta = `${CREW[approval.crewRoleKey].title} · ${agoLabel(approval.createdAt, now)}`;
  const content = (
    <Card>
      <Stack gap={14}>
        <CardHeader title={approval.title} subtitle={approval.summary} />
        {body ? (
          <Inset>
            <p style={{ whiteSpace: 'pre-line', margin: 0 }}>{body}</p>
          </Inset>
        ) : null}
        <EmptyState>
          Approving, editing and rejecting from this page arrive with the approvals engine.
        </EmptyState>
      </Stack>
    </Card>
  );
  return (
    <AppScreen
      active="approvals"
      desktop={
        <>
          <Breadcrumbs items={[{ label: 'Approvals', href: '/app/approvals' }, { label: approval.title }]} />
          <PageHead eyebrow={meta} title={approval.title} />
          {content}
        </>
      }
      mobile={{
        title: CREW[approval.crewRoleKey].title,
        subtitle: agoLabel(approval.createdAt, now),
        back: { href: '/app/approvals', label: 'Back to approvals' },
        body: <MobileCard>{content}</MobileCard>,
      }}
    />
  );
}
