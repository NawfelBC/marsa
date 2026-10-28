'use client';

import { ICON_STROKE, IconButton, Menu, MenuHeader, MenuLink } from '@marsa/ui/legacy';
import { Bell } from 'lucide-react';
import { markNotificationsReadAction } from './actions';
import { signOutAction } from '../../login/actions';

export interface NotificationItem {
  id: string;
  title: string;
  body: string | null;
  link: string | null;
  age: string;
  read: boolean;
}

/** The bell: latest notifications, newest first, and "Mark all as read". */
export function NotificationsMenu({ items, unread }: { items: NotificationItem[]; unread: number }) {
  return (
    <Menu
      label="Notifications"
      wide
      trigger={(props) => (
        <IconButton
          label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
          icon={<Bell size={18} strokeWidth={ICON_STROKE} aria-hidden="true" />}
          badge={unread > 0}
          {...props}
        />
      )}
    >
      <MenuHeader title="Notifications" sub={unread > 0 ? `${unread} unread` : 'All caught up'} />
      {items.length === 0 ? (
        <p className="m-menu-empty">Nothing yet. Approvals assigned to you and failures show up here.</p>
      ) : (
        items.map((n) =>
          n.link ? (
            <a key={n.id} className="m-menu-item" href={n.link}>
              {n.title}
              <small>
                {n.body ? `${n.body} · ` : ''}
                {n.age}
              </small>
            </a>
          ) : (
            <div key={n.id} className="m-menu-item">
              {n.title}
              <small>
                {n.body ? `${n.body} · ` : ''}
                {n.age}
              </small>
            </div>
          ),
        )
      )}
      {unread > 0 ? (
        <form action={markNotificationsReadAction}>
          <button type="submit" className="m-menu-item">
            Mark all as read
          </button>
        </form>
      ) : null}
    </Menu>
  );
}

/** The avatar: who is signed in, profile, team (owners), sign out. */
export function AvatarMenu({
  initials,
  name,
  title,
  tenantName,
  canManageTeam,
  offlineDemo = false,
}: {
  initials: string;
  name: string;
  title: string | null;
  tenantName: string | null;
  canManageTeam: boolean;
  /** The operator demoing in offline mode (09 §3.5): a 4 px dot only they know to look for. */
  offlineDemo?: boolean;
}) {
  return (
    <Menu
      label="Account"
      trigger={(props) => (
        <button type="button" className="m-avatar" {...props}>
          {initials}
          {offlineDemo ? <span className="m-avatar-dot" aria-hidden="true" /> : null}
          <span className="m-sr">Account menu, {name}</span>
        </button>
      )}
    >
      <MenuHeader
        title={name}
        sub={[title, tenantName, offlineDemo ? 'Offline demo mode' : null].filter(Boolean).join(' · ')}
      />
      <MenuLink href="/app/settings/profile">Your profile</MenuLink>
      {canManageTeam ? <MenuLink href="/app/settings/team">Team and access</MenuLink> : null}
      <form action={signOutAction}>
        <button type="submit" className="m-menu-item">
          Sign out
        </button>
      </form>
    </Menu>
  );
}
