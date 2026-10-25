import {
  Card,
  CardHeader,
  EmptyState,
  MobileCard,
  MobileHello,
  MobileList,
  PageHead,
  Stack,
} from '@marsa/ui';
import type { Metadata } from 'next';
import { appNow } from '@/lib/server';
import { ApprovalItem, ApprovalRow } from '../_components/approvals';
import { shellData } from '../_shell/data';
import { AppScreen } from '../_shell/screen';

export const metadata: Metadata = { title: 'Approvals' };

// The queue, read-only until the approvals engine (M4) adds filters, the detail page and decisions.
export default async function ApprovalsPage() {
  const { pending, tenant } = await shellData();
  const now = appNow();
  const sub =
    pending.length === 0
      ? 'Nothing is waiting for your decision.'
      : `${pending.length} drafts and checks are waiting for your decision.`;
  return (
    <AppScreen
      active="approvals"
      desktop={
        <>
          <PageHead eyebrow={tenant.name} title="Approvals" sub={sub} />
          <Card>
            <Stack gap={10}>
              <CardHeader title="Waiting for your decision" />
              {pending.length === 0 ? (
                <EmptyState>Nothing is waiting for your decision.</EmptyState>
              ) : (
                pending.map((a) => <ApprovalRow key={a.id} approval={a} now={now} />)
              )}
            </Stack>
          </Card>
        </>
      }
      mobile={{
        title: 'Approvals',
        subtitle: `${pending.length} waiting`,
        body: (
          <>
            <MobileHello title="Approvals" sub={sub} />
            {pending.length === 0 ? (
              <MobileCard>
                <EmptyState>Nothing is waiting for your decision.</EmptyState>
              </MobileCard>
            ) : (
              <MobileList>
                {pending.map((a, i) => (
                  <ApprovalItem key={a.id} approval={a} now={now} first={i === 0} />
                ))}
              </MobileList>
            )}
          </>
        ),
      }}
    />
  );
}
