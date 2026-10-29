import type { NotificationKind } from '@marsa/core/enums';
import { clockTime, shortDate } from '@marsa/core/metrics';
import { localDateString, localParts } from '@marsa/core/time';

// Notifications (design/screens/Notifications, PhoneNotifications): the views, the Today / Earlier groups,
// each row's icon and tone, and its time. Pure, so it is unit-tested.

export const NOTIFICATION_VIEWS = ['all', 'approvals', 'mentions', 'system'] as const;
export type NotificationView = (typeof NOTIFICATION_VIEWS)[number];

export const VIEW_KINDS: Record<Exclude<NotificationView, 'all'>, readonly NotificationKind[]> = {
  approvals: ['approval_assigned', 'approval_failed'],
  mentions: ['mention'],
  system: ['crew_attention', 'escalation', 'system'],
};

export function parseNotificationView(v: string | string[] | undefined): NotificationView {
  return NOTIFICATION_VIEWS.find((x) => x === v) ?? 'all';
}

export function inView(kind: NotificationKind, view: NotificationView): boolean {
  return view === 'all' || VIEW_KINDS[view].includes(kind);
}

interface Item {
  kind: NotificationKind;
  readAt: Date | null;
  createdAt: Date;
}

/** Unread per view (the tabs' counts, "Approvals 2"), from the unread count of each kind. */
export function unreadCounts(
  byKind: ReadonlyArray<{ kind: NotificationKind; n: number }>,
): Record<NotificationView, number> {
  const counts = { all: 0, approvals: 0, mentions: 0, system: 0 };
  for (const { kind, n } of byKind) for (const v of NOTIFICATION_VIEWS) if (inView(kind, v)) counts[v] += n;
  return counts;
}

/** Today's first, then the rest; an empty group is left out. */
export function groupByDay<T extends Item>(
  items: T[],
  now: Date,
  timeZone: string,
): Array<{ key: 'today' | 'earlier'; title: string; items: T[] }> {
  const today = localDateString(now, timeZone);
  const groups = [
    {
      key: 'today' as const,
      title: 'Today',
      items: items.filter((n) => localDateString(n.createdAt, timeZone) === today),
    },
    {
      key: 'earlier' as const,
      title: 'Earlier',
      items: items.filter((n) => localDateString(n.createdAt, timeZone) !== today),
    },
  ];
  return groups.filter((g) => g.items.length > 0);
}

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** The clock today; within the week "Mon 06:00"; before, "Fri 23 Oct". */
export function notificationTime(at: Date, now: Date, timeZone: string): string {
  if (localDateString(at, timeZone) === localDateString(now, timeZone)) return clockTime(at, timeZone);
  const p = localParts(at, timeZone);
  const day = WEEKDAY[new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay()] ?? '';
  const days =
    (Date.parse(localDateString(now, timeZone)) - Date.parse(localDateString(at, timeZone))) / 86_400_000;
  return days < 7 ? `${day} ${clockTime(at, timeZone)}` : `${day} ${shortDate(at, timeZone)}`;
}

export type NotificationIcon =
  | 'document'
  | 'invoice'
  | 'quote'
  | 'approval'
  | 'shipment'
  | 'mention'
  | 'alert'
  | 'report'
  | 'team'
  | 'bell';
export type NotificationTone = 'warn' | 'crit' | 'ok' | null;

/** The row's icon tile: what it is about (from its link), coloured by how urgent the kind is. */
export function notificationLook(
  kind: NotificationKind,
  link: string | null,
): { icon: NotificationIcon; tone: NotificationTone } {
  if (kind === 'approval_failed') return { icon: 'alert', tone: 'crit' };
  if (kind === 'mention') return { icon: 'mention', tone: null };
  const path = link ?? '';
  const subject: NotificationIcon = path.startsWith('/app/checks')
    ? 'document'
    : path.startsWith('/app/invoices')
      ? 'invoice'
      : path.startsWith('/app/quotes')
        ? 'quote'
        : path.startsWith('/app/shipments')
          ? 'shipment'
          : path.startsWith('/app/reports')
            ? 'report'
            : path.startsWith('/app/settings/team')
              ? 'team'
              : path.startsWith('/app/approvals')
                ? 'approval'
                : kind === 'crew_attention' || kind === 'escalation'
                  ? 'alert'
                  : 'bell';
  return {
    icon: subject,
    tone: kind === 'crew_attention' || kind === 'escalation' || kind === 'approval_assigned' ? 'warn' : null,
  };
}
