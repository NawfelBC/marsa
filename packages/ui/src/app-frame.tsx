import { Bell, SlidersHorizontal } from 'lucide-react';
import type { ReactNode } from 'react';
import { Brand } from './brand';
import { cx } from './cx';
import { SearchInput } from './forms';
import { ICON_STROKE } from './icons';

/** Desktop page: padding plus the 1320px column with a 24px gap. */
export function AppPage({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cx('m-page', className)}>
      <div className="m-wrap">{children}</div>
    </div>
  );
}

/** Brand, nav and tools; wraps on narrow desktop widths. */
export function TopBar({ brand, nav, tools }: { brand?: ReactNode; nav?: ReactNode; tools?: ReactNode }) {
  return (
    <header className="m-top">
      {brand ?? <Brand href="/app" />}
      {nav}
      {tools ? <div className="m-tools">{tools}</div> : null}
    </header>
  );
}

/** Orange count pill; renders nothing when n is 0. */
export function CountBadge({ n, label }: { n: number; label?: string }) {
  if (n <= 0) return null;
  return (
    <span className="m-count" aria-label={label ?? `${n} pending`}>
      {n}
    </span>
  );
}

export interface NavItem {
  label: string;
  href: string;
  count?: number;
  countLabel?: string;
  active?: boolean;
}

export function PillNav({ items, label = 'Main' }: { items: NavItem[]; label?: string }) {
  // More than the seven pills of the mockups (the Full package): the dense bar keeps one row at 1440.
  return (
    <nav className={cx('m-pillnav', items.length > 7 && 'm-pillnav--dense')} aria-label={label}>
      {items.map((item) => (
        <a
          key={item.href}
          className={cx('m-pill', item.active && 'is-on')}
          href={item.href}
          aria-current={item.active ? 'page' : undefined}
        >
          {item.label}
          {item.count !== undefined ? <CountBadge n={item.count} label={item.countLabel} /> : null}
        </a>
      ))}
    </nav>
  );
}

/** The top-bar search field with the Ctrl K hint (the command palette is wired in M12). */
export function GlobalSearch({
  placeholder = 'Search anything',
  shortcut = 'Ctrl K',
}: {
  placeholder?: string;
  shortcut?: string;
}) {
  return <SearchInput label="Search" placeholder={placeholder} shortcut={shortcut} name="q" />;
}

export interface IconButtonProps {
  /** Required accessible name: icon-only buttons have no visible text. */
  label: string;
  icon: ReactNode;
  href?: string;
  /** Orange notification dot. */
  badge?: boolean;
  className?: string;
  onClick?: () => void;
  'aria-expanded'?: boolean;
  'aria-haspopup'?: 'menu' | 'dialog' | true;
  'aria-controls'?: string;
  'aria-current'?: 'page';
}

export function IconButton({ label, icon, href, badge, className, ...rest }: IconButtonProps) {
  const content = (
    <>
      {icon}
      {badge ? <span className="m-iconbtn-dot" aria-hidden="true" /> : null}
    </>
  );
  if (href) {
    return (
      <a
        className={cx('m-iconbtn', className)}
        href={href}
        aria-label={label}
        aria-current={rest['aria-current']}
      >
        {content}
      </a>
    );
  }
  return (
    <button type="button" className={cx('m-iconbtn', className)} aria-label={label} {...rest}>
      {content}
    </button>
  );
}

export function NotificationsButton({ unread, onClick }: { unread: boolean; onClick?: () => void }) {
  return (
    <IconButton
      label={unread ? 'Notifications, unread' : 'Notifications'}
      icon={<Bell size={18} strokeWidth={ICON_STROKE} aria-hidden="true" />}
      badge={unread}
      onClick={onClick}
    />
  );
}

/** `active` on the settings pages: the button lights like the current pill (Settings mockup). */
export function SettingsButton({ href, active = false }: { href: string; active?: boolean }) {
  return (
    <IconButton
      label="Rules and settings"
      href={href}
      className={active ? 'is-on' : undefined}
      aria-current={active ? 'page' : undefined}
      icon={<SlidersHorizontal size={18} strokeWidth={ICON_STROKE} aria-hidden="true" />}
    />
  );
}

export function Avatar({
  initials,
  name,
  size = 'md',
}: {
  initials: string;
  name: string;
  size?: 'md' | 'sm';
}) {
  return (
    <span className={size === 'md' ? 'm-avatar' : 'mm-avatar'} role="img" aria-label={name}>
      {initials}
    </span>
  );
}

export interface Crumb {
  label: string;
  href?: string;
}

export function Breadcrumbs({ items }: { items: Crumb[] }) {
  return (
    <nav className="m-crumbs" aria-label="Breadcrumb">
      <ol>
        {items.map((item, index) => {
          const last = index === items.length - 1;
          return (
            <li key={`${item.label}-${index}`}>
              {item.href && !last ? (
                <a href={item.href}>{item.label}</a>
              ) : (
                <span aria-current={last ? 'page' : undefined}>{item.label}</span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Page head: eyebrow, title, subtitle on the left; actions on the right, aligned to the bottom. */
export function PageHead({
  eyebrow,
  title,
  sub,
  actions,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  sub?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="m-head" style={{ alignItems: 'flex-end' }}>
      <div className="m-stack" style={{ gap: 6, minWidth: 0 }}>
        {eyebrow ? <span className="m-eyebrow">{eyebrow}</span> : null}
        <h1 className="m-h1">{title}</h1>
        {sub ? <p className="m-sub">{sub}</p> : null}
      </div>
      {actions ? (
        <div className="m-cluster" style={{ gap: 10 }}>
          {actions}
        </div>
      ) : null}
    </div>
  );
}
