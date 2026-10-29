import { describe, expect, it } from 'vitest';
import {
  groupByDay,
  inView,
  notificationLook,
  notificationTime,
  parseNotificationView,
  unreadCounts,
} from './view';

const now = new Date('2026-10-27T05:46:00Z'); // Tuesday 09:46 in Dubai
const tz = 'Asia/Dubai';

describe('views and counts', () => {
  it('sorts kinds into Approvals, Mentions and System; counts per view from the unread per kind', () => {
    expect(inView('approval_failed', 'approvals')).toBe(true);
    expect(inView('mention', 'approvals')).toBe(false);
    expect(inView('escalation', 'system')).toBe(true);
    expect(inView('mention', 'all')).toBe(true);
    const unread = [
      { kind: 'approval_assigned' as const, n: 2 },
      { kind: 'approval_failed' as const, n: 1 },
      { kind: 'mention' as const, n: 1 },
    ];
    expect(unreadCounts(unread)).toEqual({ all: 4, approvals: 3, mentions: 1, system: 0 });
    expect(unreadCounts([])).toEqual({ all: 0, approvals: 0, mentions: 0, system: 0 });
    expect(parseNotificationView('mentions')).toBe('mentions');
    expect(parseNotificationView(['x'])).toBe('all');
  });
});

describe('groupByDay', () => {
  it('today in the tenant zone first, then earlier; empty groups left out', () => {
    const late = { kind: 'system' as const, readAt: null, createdAt: new Date('2026-10-26T20:30:00Z') };
    const before = { kind: 'system' as const, readAt: null, createdAt: new Date('2026-10-26T19:30:00Z') };
    expect(groupByDay([late, before], now, tz).map((g) => [g.title, g.items])).toEqual([
      ['Today', [late]],
      ['Earlier', [before]],
    ]);
    expect(groupByDay([before], now, tz).map((g) => g.key)).toEqual(['earlier']);
    expect(groupByDay([], now, tz)).toEqual([]);
  });
});

describe('notificationTime', () => {
  it('the clock today, the weekday this week, the date before', () => {
    expect(notificationTime(new Date('2026-10-27T05:30:00Z'), now, tz)).toBe('09:30');
    expect(notificationTime(new Date('2026-10-26T02:00:00Z'), now, tz)).toBe('Mon 06:00');
    expect(notificationTime(new Date('2026-10-23T08:00:00Z'), now, tz)).toBe('Fri 12:00');
    expect(notificationTime(new Date('2026-10-16T08:00:00Z'), now, tz)).toBe('Fri 16 Oct');
  });
});

describe('notificationLook', () => {
  it('the icon follows the link; failures are critical, decisions waiting are warnings', () => {
    expect(notificationLook('approval_assigned', '/app/checks/1')).toEqual({
      icon: 'document',
      tone: 'warn',
    });
    expect(notificationLook('approval_assigned', '/app/invoices/1')).toEqual({
      icon: 'invoice',
      tone: 'warn',
    });
    expect(notificationLook('approval_failed', '/app/approvals/1')).toEqual({ icon: 'alert', tone: 'crit' });
    expect(notificationLook('mention', '/app/shipments/K-1')).toEqual({ icon: 'mention', tone: null });
    expect(notificationLook('system', '/app/reports/2026-w43')).toEqual({ icon: 'report', tone: null });
    expect(notificationLook('system', null)).toEqual({ icon: 'bell', tone: null });
    expect(notificationLook('crew_attention', null)).toEqual({ icon: 'alert', tone: 'warn' });
  });
});
