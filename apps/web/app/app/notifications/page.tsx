import { agoLabel } from '@marsa/core/metrics';
import {
  Button,
  Card,
  EmptyState,
  ListRow,
  MobileCard,
  MobileList,
  MobileListItem,
  PageHead,
  Stack,
} from '@marsa/ui';
import type { Metadata } from 'next';
import { appNow } from '@/lib/server';
import { markNotificationsReadAction } from '../_shell/actions';
import { shellData } from '../_shell/data';
import { AppScreen } from '../_shell/screen';

export const metadata: Metadata = { title: 'Notifications' };

export default async function NotificationsPage() {
  const { notifications, unread } = await shellData();
  const now = appNow();
  const markRead =
    unread > 0 ? (
      <form action={markNotificationsReadAction}>
        <Button type="submit">Mark all as read</Button>
      </form>
    ) : null;
  const empty = <EmptyState>Nothing yet. Approvals assigned to you and failures show up here.</EmptyState>;
  return (
    <AppScreen
      active={null}
      desktop={
        <>
          <PageHead
            title="Notifications"
            sub={unread > 0 ? `${unread} unread` : 'All caught up'}
            actions={markRead}
          />
          <Card>
            <Stack gap={10}>
              {notifications.length === 0
                ? empty
                : notifications.map((n) => (
                    <ListRow
                      key={n.id}
                      title={n.title}
                      desc={n.body}
                      meta={agoLabel(n.createdAt, now)}
                      href={n.link ?? undefined}
                    />
                  ))}
            </Stack>
          </Card>
        </>
      }
      mobile={{
        title: 'Notifications',
        subtitle: unread > 0 ? `${unread} unread` : 'All caught up',
        back: { href: '/app', label: 'Back to Mission Control' },
        body:
          notifications.length === 0 ? (
            <MobileCard>{empty}</MobileCard>
          ) : (
            <>
              <MobileList>
                {notifications.map((n) => (
                  <MobileListItem
                    key={n.id}
                    title={n.title}
                    desc={n.body}
                    meta={agoLabel(n.createdAt, now)}
                    href={n.link ?? undefined}
                  />
                ))}
              </MobileList>
              {markRead}
            </>
          ),
      }}
    />
  );
}
