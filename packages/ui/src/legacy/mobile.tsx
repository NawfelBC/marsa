import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Children, type HTMLAttributes, type ReactNode } from 'react';
import { LogoMark } from './brand';
import { cx } from './cx';
import { ICON_STROKE } from './icons';

// Phone shell (marsa-mobile.css). Fluid up to 767px in production; the mockups' status bar and home
// indicator are mockup chrome and are never rendered (08-design-system §3).

export function MobileShell({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('mm-screen', className)}>{children}</div>;
}

export interface MobileTopBarProps {
  title: ReactNode;
  subtitle?: ReactNode;
  /** Detail screens show a back button instead of the logo. */
  back?: { href: string; label: string };
  actions?: ReactNode;
}

export function MobileTopBar({ title, subtitle, back, actions }: MobileTopBarProps) {
  return (
    <header className="mm-top">
      {back ? (
        <a className="mm-ib mm-ib--plain" href={back.href} aria-label={back.label}>
          <ChevronLeft size={20} strokeWidth={2} aria-hidden="true" />
        </a>
      ) : (
        <LogoMark size="sm" />
      )}
      <div className="mm-toptitle">
        <strong>{title}</strong>
        {subtitle ? <span>{subtitle}</span> : null}
      </div>
      {actions}
    </header>
  );
}

export interface MobileIconButtonProps {
  label: string;
  icon: ReactNode;
  href?: string;
  /** Orange notification dot. */
  pip?: boolean;
  plain?: boolean;
  onClick?: () => void;
  className?: string;
}

export function MobileIconButton({
  label,
  icon,
  href,
  pip,
  plain,
  onClick,
  className,
}: MobileIconButtonProps) {
  const classes = cx('mm-ib', plain && 'mm-ib--plain', className);
  const content = (
    <>
      {icon}
      {pip ? <span className="mm-pip" aria-hidden="true" /> : null}
    </>
  );
  return href ? (
    <a className={classes} href={href} aria-label={label}>
      {content}
    </a>
  ) : (
    <button type="button" className={classes} aria-label={label} onClick={onClick}>
      {content}
    </button>
  );
}

/** The phone page body. It is the page's `<main>`; pass `as="div"` when it is nested inside another main. */
export function MobileBody({
  children,
  className,
  as: Tag = 'main',
}: {
  children: ReactNode;
  className?: string;
  as?: 'main' | 'div';
}) {
  return <Tag className={cx('mm-body', className)}>{children}</Tag>;
}

export function MobileHello({
  eyebrow,
  title,
  sub,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  sub?: ReactNode;
}) {
  return (
    <div className="mm-hello">
      {eyebrow ? <span className="m-eyebrow">{eyebrow}</span> : null}
      <h1 className="mm-h1">{title}</h1>
      {sub ? <p className="mm-sub">{sub}</p> : null}
    </div>
  );
}

export interface MobileSectionProps {
  title: ReactNode;
  link?: { href: string; label: string };
  /** Right-aligned extra (e.g. a count chip) when there is no link. */
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function MobileSection({ title, link, aside, children, className }: MobileSectionProps) {
  return (
    <section className={cx('mm-section', className)}>
      <div className="mm-sechead">
        <h2 className="mm-sectitle">{title}</h2>
        {link ? (
          <a className="mm-seclink" href={link.href}>
            {link.label}
          </a>
        ) : (
          aside
        )}
      </div>
      {children}
    </section>
  );
}

export function MobileCard({
  glow,
  className,
  ...props
}: HTMLAttributes<HTMLDivElement> & { glow?: boolean }) {
  return <div className={cx('mm-card', glow && 'mm-card--glow', className)} {...props} />;
}

export function StatGrid({ children }: { children: ReactNode }) {
  return <div className="mm-grid2">{children}</div>;
}

export function MobileStat({
  label,
  value,
  note,
  noteTone,
  glow,
  children,
}: {
  label: ReactNode;
  value: ReactNode;
  note?: ReactNode;
  noteTone?: 'warn' | 'ok' | 'default';
  /** The single highlighted stat of the screen. */
  glow?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={cx('mm-stat', glow && 'mm-stat--glow')}>
      <span className="mm-stat-label">{label}</span>
      <span className="mm-stat-value">{value}</span>
      {note ? (
        <span
          className={cx('mm-stat-note', noteTone && noteTone !== 'default' && `mm-stat-note--${noteTone}`)}
        >
          {note}
        </span>
      ) : null}
      {children}
    </div>
  );
}

export interface FilterChip {
  label: string;
  count?: number;
  href: string;
  active?: boolean;
}

/** Horizontal scroller of filter chips that bleeds to the screen edges. */
export function FilterChips({ items, label }: { items: FilterChip[]; label: string }) {
  return (
    <nav className="mm-scroll" aria-label={label}>
      {items.map((item) => (
        <a
          key={item.href}
          href={item.href}
          className={cx('mm-filter', item.active && 'is-on')}
          aria-current={item.active ? 'true' : undefined}
        >
          {item.label}
          {item.count !== undefined ? <b>{item.count}</b> : null}
        </a>
      ))}
    </nav>
  );
}

export function MobileList({ children, label }: { children: ReactNode; label?: string }) {
  // A named list is a real list: each item is a listitem (the wrapper adds no box of its own).
  return (
    <div className="mm-list" role={label ? 'list' : undefined} aria-label={label}>
      {label
        ? Children.map(children, (child) =>
            child === null || child === undefined || child === false ? null : (
              <div role="listitem" style={{ display: 'contents' }}>
                {child}
              </div>
            ),
          )
        : children}
    </div>
  );
}

export interface MobileListItemProps {
  tile?: ReactNode;
  meta?: ReactNode;
  /** Meta in accent colour (the item that needs action). */
  metaAccent?: boolean;
  title: ReactNode;
  desc?: ReactNode;
  amount?: ReactNode;
  /** Top-right chip, opposite the title. */
  badge?: ReactNode;
  href?: string;
  selected?: boolean;
  /** Inline actions (Review / Approve). An item with actions is not a link. */
  actions?: ReactNode;
  /** A link's chevron (default shown); lists where every row is a link may keep it for the highlighted one. */
  chevron?: boolean;
}

/** Tappable card row; the whole item is a link unless it carries inline actions. */
export function MobileListItem({
  tile,
  meta,
  metaAccent,
  title,
  desc,
  amount,
  badge,
  href,
  selected,
  actions,
  chevron = true,
}: MobileListItemProps) {
  const main = (
    <div className="mm-item-main">
      {meta ? <span className={cx('mm-meta', metaAccent && 'mm-meta--accent')}>{meta}</span> : null}
      {amount || badge ? (
        <div className="mm-item-top">
          <span className="mm-title">{title}</span>
          {amount ? <span className="mm-amount">{amount}</span> : badge}
        </div>
      ) : (
        <span className="mm-title">{title}</span>
      )}
      {desc ? <span className="mm-desc">{desc}</span> : null}
    </div>
  );
  if (actions) {
    return (
      <div className={cx('mm-item', selected && 'is-on')} style={{ flexDirection: 'column', gap: 0 }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', width: '100%' }}>
          {tile}
          {main}
        </div>
        <div className="mm-actions" style={{ width: '100%' }}>
          {actions}
        </div>
      </div>
    );
  }
  if (href) {
    return (
      <a className={cx('mm-item', selected && 'is-on')} href={href}>
        {tile}
        {main}
        {chevron ? (
          <ChevronRight className="mm-chevron" size={16} strokeWidth={2} aria-hidden="true" />
        ) : null}
      </a>
    );
  }
  return (
    <div className={cx('mm-item', selected && 'is-on')}>
      {tile}
      {main}
    </div>
  );
}

export function MobileItemActions({ children }: { children: ReactNode }) {
  return <div className="mm-actions">{children}</div>;
}

export function GroupedList({
  children,
  label,
  dashed,
}: {
  children: ReactNode;
  label?: string;
  /** Things not taken yet (crew not hired): a dashed outline with no fill. */
  dashed?: boolean;
}) {
  return (
    <div
      className="mm-group"
      aria-label={label}
      role={label ? 'group' : undefined}
      style={dashed ? { background: 'transparent', borderStyle: 'dashed' } : undefined}
    >
      {children}
    </div>
  );
}

export interface CellProps {
  title: ReactNode;
  desc?: ReactNode;
  /** Right side: a value, a chip, a switch. */
  value?: ReactNode;
  icon?: ReactNode;
  href?: string;
  chevron?: boolean;
}

/** Settings-style row inside a GroupedList. */
export function Cell({ title, desc, value, icon, href, chevron = Boolean(href) }: CellProps) {
  const content = (
    <>
      {icon}
      <div className="mm-cell-main">
        <span className="mm-cell-title">{title}</span>
        {desc ? <span className="mm-cell-desc">{desc}</span> : null}
      </div>
      {value !== undefined ? (
        typeof value === 'string' || typeof value === 'number' ? (
          <span className="mm-cell-value">{value}</span>
        ) : (
          value
        )
      ) : null}
      {chevron ? <ChevronRight className="mm-chevron" size={16} strokeWidth={2} aria-hidden="true" /> : null}
    </>
  );
  return href ? (
    <a className="mm-cell" href={href}>
      {content}
    </a>
  ) : (
    <div className="mm-cell">{content}</div>
  );
}

export function KeyValue({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div className="mm-kv">
      <span>{label}</span>
      <b>{value}</b>
    </div>
  );
}

/** Detail screens only: the main decision, sticky at the bottom; replaces the tab bar. */
export function StickyActionBar({ children, label = 'Actions' }: { children: ReactNode; label?: string }) {
  return (
    <div className="mm-actionbar" role="group" aria-label={label}>
      {children}
    </div>
  );
}

export interface TabBarItem {
  label: string;
  href: string;
  icon: ReactNode;
  badge?: number;
  active?: boolean;
}

/** Bottom tab bar on top-level phone screens: Home · Approvals · Shipments · Invoices · More. */
export function TabBar({ items }: { items: TabBarItem[] }) {
  return (
    <nav className="mm-tabbar" aria-label="Main">
      {items.map((item) => (
        <a
          key={item.href}
          className={cx('mm-tabbtn', item.active && 'is-on')}
          href={item.href}
          aria-current={item.active ? 'page' : undefined}
        >
          {item.icon}
          {item.label}
          {item.badge ? (
            <span className="mm-badge" aria-label={`${item.badge} pending`}>
              {item.badge}
            </span>
          ) : null}
        </a>
      ))}
    </nav>
  );
}

export const TAB_ICON_PROPS = { size: 22, strokeWidth: ICON_STROKE, 'aria-hidden': true } as const;
