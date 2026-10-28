'use client';

import type { Theme } from '@marsa/core/enums';
import { Menu, MenuButton, MenuHeader, SideUser, ThemeToggle } from '@marsa/ui';
import { LogOut } from 'lucide-react';
import { saveThemeAction } from '@/lib/theme-actions';
import { signOutAction } from '../../login/actions';

/** The operator at the foot of the console's sidebar: sign out, and the theme switch. */
export function OpsAccount({ initials, name, theme }: { initials: string; name: string; theme: Theme }) {
  return (
    <SideUser
      initials={initials}
      name={name}
      role="Operator"
      menu={(row) => (
        <Menu
          label="Account"
          placement="above"
          trigger={(props) => (
            <button type="button" className="side-user-row" {...props}>
              {row}
              <span className="sr-only">Account menu, {name}</span>
            </button>
          )}
        >
          <MenuHeader title={name} sub="Marsa operator" />
          <form action={signOutAction}>
            <MenuButton type="submit" icon={<LogOut size={15} strokeWidth={1.8} aria-hidden />}>
              Sign out
            </MenuButton>
          </form>
        </Menu>
      )}
      tools={
        <ThemeToggle
          initial={theme}
          onChange={(t) => {
            void saveThemeAction(t);
          }}
        />
      }
    />
  );
}
