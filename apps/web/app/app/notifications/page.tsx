import { formatNumber } from '@marsa/core/format';
import { notificationsRepo, tenantsRepo } from '@marsa/db';
import { Button, EmptyState } from '@marsa/ui';
import {
  Bell,
  ChartColumn,
  CircleCheck,
  File,
  MessageCircle,
  Package,
  ReceiptText,
  Tag,
  TriangleAlert,
  UserPlus,
  type LucideIcon,
} from 'lucide-react';
import type { Metadata } from 'next';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { markNotificationsReadAction } from '../_shell/actions';
import { AppScreen } from '../_shell/screen';
import {
  groupByDay,
  notificationLook,
  notificationTime,
  parseNotificationView,
  unreadCounts,
  VIEW_KINDS,
  type NotificationIcon,
  type NotificationView,
} from './_lib/view';

export const metadata: Metadata = { title: 'Notifications' };

// Notifications (design/screens/Notifications, PhoneNotifications): in-app only, the things that need
// this person (approvals assigned to them, mentions, failed sends, crew problems), newest first, grouped
// by day. The crew's routine work stays in the activity feed.

/** The newest notifications shown; older ones are not lost, only not listed. */
const SHOWN = 100;

const ICONS: Record<NotificationIcon, LucideIcon> = {
  document: File,
  invoice: ReceiptText,
  quote: Tag,
  approval: CircleCheck,
  shipment: Package,
  mention: MessageCircle,
  alert: TriangleAlert,
  report: ChartColumn,
  team: UserPlus,
  bell: Bell,
};

const VIEWS: Array<{ key: NotificationView; label: string; counted: boolean }> = [
  { key: 'all', label: 'All', counted: false },
  { key: 'approvals', label: 'Approvals', counted: true },
  { key: 'mentions', label: 'Mentions', counted: true },
  { key: 'system', label: 'System', counted: false },
];

const viewHref = (v: NotificationView) =>
  v === 'all' ? '/app/notifications' : `/app/notifications?view=${v}`;

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const view = parseNotificationView((await searchParams).view);
  const { scope, user } = await requireAppUser('/app/notifications');
  // The list and the counts come from the database, so older unread ones are never missed (the bell's count).
  const [shown, byKind, tenant, now] = await Promise.all([
    notificationsRepo.listNotifications(scope, user.id, SHOWN, view === 'all' ? undefined : VIEW_KINDS[view]),
    notificationsRepo.unreadByKind(scope, user.id),
    tenantsRepo.getTenant(scope),
    businessNow(scope),
  ]);
  const tz = tenant.timezone;
  const counts = unreadCounts(byKind);
  const unread = counts.all;
  const groups = groupByDay(shown, now, tz);

  const empty = (
    <EmptyState icon={<Bell size={18} strokeWidth={1.8} aria-hidden />} title="Nothing yet">
      {view === 'all'
        ? 'Approvals assigned to you, mentions and failed sends show up here.'
        : 'Nothing of this kind yet.'}
    </EmptyState>
  );

  const markAll = (phone: boolean) =>
    unread > 0 ? (
      <form action={markNotificationsReadAction}>
        <Button
          type="submit"
          variant={phone ? 'ghost' : 'secondary'}
          className={phone ? 'nt-mark' : undefined}
        >
          {phone ? 'Mark all read' : 'Mark all as read'}
        </Button>
      </form>
    ) : null;

  const rows = (items: typeof shown, phone: boolean) =>
    items.map((n) => {
      const look = notificationLook(n.kind, n.link);
      const Icon = ICONS[look.icon];
      const content = (
        <>
          <span className={n.readAt ? 'nt-dot' : 'nt-dot on'}>
            {n.readAt ? null : <span className="sr-only">Unread: </span>}
          </span>
          {phone ? null : (
            <span className={look.tone ? `nt-ico ${look.tone}` : 'nt-ico'} aria-hidden="true">
              <Icon size={15} strokeWidth={1.8} />
            </span>
          )}
          <span className="nt-main">
            <span className="nt-title" dir="auto">
              {n.title}
            </span>
            {n.body ? (
              <span className={phone && !n.readAt ? 'nt-body' : 'meta'} dir="auto">
                {n.body}
              </span>
            ) : null}
            {phone ? <span className="meta num">{notificationTime(n.createdAt, now, tz)}</span> : null}
          </span>
          {phone ? null : <span className="meta num nt-time">{notificationTime(n.createdAt, now, tz)}</span>}
        </>
      );
      const cls = n.readAt ? 'nt-row' : 'nt-row unread';
      return n.link ? (
        <a key={n.id} href={n.link} className={cls}>
          {content}
        </a>
      ) : (
        <div key={n.id} className={cls}>
          {content}
        </div>
      );
    });

  const desktop = (
    <div className="nt-page">
      <header className="nt-head">
        <div className="stack" style={{ gap: 2 }}>
          <h1 className="h1 sm">Notifications</h1>
          <span className="meta">
            {unread > 0 ? (
              <>
                <span className="num">{formatNumber(unread)}</span> unread
              </>
            ) : (
              'All caught up'
            )}{' '}
            · only things that need you, nothing the crew already handled
          </span>
        </div>
        {markAll(false)}
      </header>
      <nav className="tabs" aria-label="Filter notifications">
        {VIEWS.map((v) => {
          const on = v.key === view;
          return (
            <a
              key={v.key}
              href={viewHref(v.key)}
              className={on ? 'on' : undefined}
              aria-current={on ? 'page' : undefined}
            >
              {v.label}
              {v.counted && counts[v.key] > 0 ? (
                <>
                  {' '}
                  <span className="num">{formatNumber(counts[v.key])}</span>
                </>
              ) : null}
            </a>
          );
        })}
      </nav>
      {groups.length === 0 ? (
        <div className="panel">{empty}</div>
      ) : (
        groups.map((g) => (
          <section key={g.key} aria-labelledby={`nt-${g.key}`}>
            <h2 className="nt-group" id={`nt-${g.key}`}>
              {g.title}
            </h2>
            <div className="panel">{rows(g.items, false)}</div>
          </section>
        ))
      )}
      <p className="meta" style={{ margin: '8px 0 0' }}>
        In-app only. Approvals, mentions and failed sends notify you here; the crew&apos;s routine work stays
        in the activity feed.
      </p>
    </div>
  );

  const phoneBody = (
    <>
      <h1 className="sr-only">Notifications</h1>
      {shown.length === 0 ? (
        <div className="group">{empty}</div>
      ) : (
        groupByDay(shown, now, tz).map((g) => {
          const fresh = g.items.filter((n) => !n.readAt).length;
          return (
            <section key={g.key} className="nt-p-group" aria-labelledby={`nt-p-${g.key}`}>
              <h2 className="nt-group" id={`nt-p-${g.key}`}>
                {g.title}
                {fresh > 0 ? ` · ${formatNumber(fresh)} unread` : ''}
              </h2>
              <div className="group">{rows(g.items, true)}</div>
            </section>
          );
        })
      )}
    </>
  );

  return (
    <AppScreen
      active={null}
      desktop={desktop}
      mobile={{
        title: 'Notifications',
        back: { href: '/app', label: 'Back to home' },
        ...(unread > 0 ? { actions: markAll(true) } : {}),
        body: phoneBody,
      }}
    />
  );
}
