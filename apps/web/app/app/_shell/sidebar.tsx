'use client';

import type { Theme } from '@marsa/core/enums';
import { LogoTile, Menu, MenuButton, MenuDivider, MenuHeader, MenuLink, ThemeToggle } from '@marsa/ui';
import { ChevronDown, LogOut, Plug, Settings2, UserRound, Users } from 'lucide-react';
import type { ReactNode } from 'react';
import { saveThemeAction } from '@/lib/theme-actions';
import { signOutAction } from '../../login/actions';

const ICON = { size: 15, strokeWidth: 1.8, 'aria-hidden': true } as const;

/** The company switcher (design/screens/Main): one company per person, so it opens the company's settings. */
export function CompanyMenu({ name, canManageTeam }: { name: string; canManageTeam: boolean }) {
  return (
    <Menu
      label="Company"
      trigger={(props) => (
        <button type="button" className="ws" aria-label={`${name}, company menu`} {...props}>
          <LogoTile size={24} />
          <span className="ws-name">{name}</span>
          <ChevronDown size={14} strokeWidth={1.8} aria-hidden />
        </button>
      )}
    >
      <MenuHeader title={name} />
      <MenuLink href="/app/settings/profile" icon={<Settings2 {...ICON} />}>
        Rules and settings
      </MenuLink>
      {canManageTeam ? (
        <MenuLink href="/app/settings/team" icon={<Users {...ICON} />}>
          Team and access
        </MenuLink>
      ) : null}
      <MenuLink href="/app/settings/connections" icon={<Plug {...ICON} />}>
        Connections
      </MenuLink>
    </Menu>
  );
}

/** The person at the foot of the sidebar: profile and sign out. */
export function AccountMenu({
  row,
  name,
  sub,
  offlineDemo,
}: {
  row: ReactNode;
  name: string;
  sub: string;
  /** The operator demoing in offline mode (09 §3.5): a 4 px dot only they know to look for. */
  offlineDemo: boolean;
}) {
  return (
    <Menu
      label="Account"
      placement="above"
      trigger={(props) => (
        <button type="button" className="side-user-row" {...props}>
          {row}
          {offlineDemo ? <span className="offline-dot" aria-hidden="true" /> : null}
          <span className="sr-only">Account menu, {name}</span>
        </button>
      )}
    >
      <MenuHeader title={name} sub={offlineDemo ? `${sub} · Offline demo mode` : sub} />
      <MenuLink href="/app/settings/profile" icon={<UserRound {...ICON} />}>
        Your profile
      </MenuLink>
      <MenuDivider />
      <form action={signOutAction}>
        <MenuButton type="submit" icon={<LogOut {...ICON} />}>
          Sign out
        </MenuButton>
      </form>
    </Menu>
  );
}

/** The light/dark switch; the choice is saved to the profile so other devices follow. */
export function ThemeSwitch({ initial, variant }: { initial: Theme; variant?: 'icon' | 'segmented' }) {
  return (
    <ThemeToggle
      initial={initial}
      variant={variant}
      onChange={(theme) => {
        void saveThemeAction(theme);
      }}
    />
  );
}
