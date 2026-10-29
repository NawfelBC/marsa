import type { ReactNode } from 'react';
import { cx } from './cx';

// The desktop frame (design/screens/Main, Ops): a 236 px sidebar on --bg and the page in one bordered
// main panel. One route renders both layouts; CSS shows the desktop one from 768 px (DesktopOnly /
// MobileOnly).

export function DesktopOnly({ children }: { children: ReactNode }) {
  return <div className="only-desktop">{children}</div>;
}

export function MobileOnly({ children }: { children: ReactNode }) {
  return <div className="only-mobile">{children}</div>;
}

export interface NavItem {
  key: string;
  label: string;
  href: string;
  icon: ReactNode;
  active?: boolean;
  /** The accent count ("needs you"). */
  count?: number;
  countLabel?: string;
  /** A quiet note on the right ("142", "8 working"). */
  note?: string;
  /** A pulsing green dot on the right, with what it means ("crew working"). */
  pulse?: string;
}

/**
 * A group of sidebar links. Inside a `<nav>` (the app's Main navigation holds several groups) it is a
 * labelled group; on its own it is the navigation landmark itself.
 */
export function SideNav({
  label,
  title,
  items,
  grouped = false,
}: {
  label: string;
  title?: string;
  items: NavItem[];
  grouped?: boolean;
}) {
  const links = items.map((item) => (
    <a
      key={item.key}
      href={item.href}
      className={item.active ? 'on' : undefined}
      aria-current={item.active ? 'page' : undefined}
    >
      {item.icon}
      {item.label}
      {/* A space, so the count is read as a separate word (flex drops it visually). */}
      {item.count || item.note ? ' ' : null}
      {item.count ? (
        <>
          <span className="count" aria-hidden="true">
            {item.count > 99 ? '99+' : item.count}
          </span>
          {item.countLabel ? <span className="sr-only">, {item.countLabel}</span> : null}
        </>
      ) : item.note ? (
        <span className="count-m">{item.note}</span>
      ) : item.pulse ? (
        <span className="live-pulse c-ok nav-pulse" role="img" aria-label={item.pulse} />
      ) : null}
    </a>
  ));
  const list = grouped ? (
    <div className="nav" role="group" aria-label={label}>
      {links}
    </div>
  ) : (
    <nav className="nav" aria-label={label}>
      {links}
    </nav>
  );
  if (!title) return list;
  return (
    <div>
      <div className="grp" aria-hidden="true">
        {title}
      </div>
      {list}
    </div>
  );
}

/** The person signed in, at the foot of the sidebar, with room for the account menu and theme switch. */
export function SideUser({
  initials,
  name,
  role,
  menu,
  tools,
}: {
  initials: string;
  name: string;
  role: string | null;
  /** Wraps the avatar and name in a trigger (the account menu); omit for a plain row. */
  menu?: (row: ReactNode) => ReactNode;
  tools?: ReactNode;
}) {
  const row = (
    <>
      <span className="avatar">{initials}</span>
      <span className="side-user-name">
        <span>{name}</span>
        {role ? <span>{role}</span> : null}
      </span>
    </>
  );
  return (
    <div className="side-user">
      {menu ? menu(row) : <span className="side-user-row">{row}</span>}
      {tools}
    </div>
  );
}

export function AppShell({
  sidebar,
  children,
  variant = 'app',
  mainClassName,
}: {
  sidebar: ReactNode;
  children: ReactNode;
  /** `ops`: the operator console's denser scale and 220 px sidebar. */
  variant?: 'app' | 'ops';
  mainClassName?: string;
}) {
  return (
    <div className={cx('app shell', variant === 'ops' && 'ops')}>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <aside className="side" aria-label="Sidebar">
        {sidebar}
      </aside>
      <main id="main" className={cx('main-panel', mainClassName)}>
        {children}
      </main>
    </div>
  );
}
