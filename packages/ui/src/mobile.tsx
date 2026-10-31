import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { cx } from './cx';
import { LogoTile } from './logo';
import { Skeleton } from './states';

// The phone frame (design/screens/Phone*): a 56 px top bar, the body, and either the 84 px tab bar or, on
// detail screens, a sticky action bar. No fake status bar: the real one belongs to the phone.

export function MobileShell({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('app mob', className)}>{children}</div>;
}

export function MobileTopBar({
  title,
  subtitle,
  back,
  actions,
  brand = false,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  /** Detail screens: a back button and a centred title instead of the logo. */
  back?: { href: string; label: string; icon: ReactNode };
  actions?: ReactNode;
  /** Top-level screens: the logo before the title (the company name on Home). */
  brand?: boolean;
}) {
  if (back) {
    return (
      <header className="mob-top detail">
        <a href={back.href} className="ib" aria-label={back.label}>
          {back.icon}
        </a>
        <div className="mob-title">
          <span>{title}</span>
          {subtitle ? <span>{subtitle}</span> : null}
        </div>
        <div className="mob-actions">{actions ?? <span className="ib-gap" aria-hidden="true" />}</div>
      </header>
    );
  }
  return (
    <header className="mob-top">
      <div className="mob-brand">
        {brand ? <LogoTile size={26} /> : null}
        <span className={brand ? 'mob-h brand' : 'mob-h'}>{title}</span>
        {subtitle ? <span className="meta num">{subtitle}</span> : null}
      </div>
      <div className="mob-actions">{actions}</div>
    </header>
  );
}

export function MobileBody({
  children,
  detail = false,
  dense = false,
  className,
}: {
  children: ReactNode;
  detail?: boolean;
  /** Lists that start with filters: 14 px rhythm (PhoneApprovals). */
  dense?: boolean;
  /** A screen's own rhythm (PhoneHome's 12 px). */
  className?: string;
}) {
  return <main className={cx('mob-body', detail && 'detail', dense && 'dense', className)}>{children}</main>;
}

export interface TabBarItem {
  key: string;
  label: string;
  href: string;
  icon: ReactNode;
  active?: boolean;
  badge?: number;
}

/** The phone's main navigation; `label` only changes for a sample drawn inside another page. */
export function TabBar({
  items,
  label = 'Main',
  pendingKey,
}: {
  items: TabBarItem[];
  label?: string;
  /**
   * The tab just tapped whose screen is still loading: it lights at once, like a native tab bar, while
   * `aria-current` stays on the page actually shown.
   */
  pendingKey?: string;
}) {
  return (
    <nav className="tabbar" aria-label={label}>
      {items.map((t) => (
        <a
          key={t.key}
          href={t.href}
          className={cx('tab', (pendingKey ? t.key === pendingKey : t.active) && 'on')}
          aria-current={t.active ? 'page' : undefined}
        >
          <span className="tab-icon">
            {t.icon}
            {t.badge ? (
              <>
                <span className="tab-badge" aria-hidden="true">
                  {t.badge > 99 ? '99+' : t.badge}
                </span>
                <span className="sr-only">, {t.badge} waiting</span>
              </>
            ) : null}
          </span>
          {t.label}
        </a>
      ))}
    </nav>
  );
}

/**
 * The outline of a phone screen while it loads: the home cards, the More menu, or a list under its
 * filter chips (`list`), a search field and chips (`search`), or a segmented control (`segmented`).
 */
export type MobileSkeletonShape = 'home' | 'menu' | 'list' | 'search' | 'segmented';

const LIST_ROWS = [
  ['72%', '48%', '30%'],
  ['64%', '56%', '34%'],
  ['78%', '42%', '28%'],
  ['58%', '50%', '32%'],
  ['70%', '46%', '26%'],
  ['62%', '52%', '30%'],
] as const;

function SkeletonShape({ shape }: { shape: MobileSkeletonShape }) {
  if (shape === 'home') {
    return (
      <>
        <div className="skel-lines">
          <Skeleton width={110} />
          <Skeleton width={210} height={22} />
          <Skeleton width={250} height={12} />
        </div>
        {[0, 1, 2].map((i) => (
          <div key={i} className="group skel-card">
            <div className="skel-lines">
              <Skeleton width={56} />
              <Skeleton width={92} height={26} />
              <Skeleton width={150} />
            </div>
          </div>
        ))}
      </>
    );
  }
  if (shape === 'menu') {
    return (
      <>
        <div className="group skel-profile">
          <Skeleton width={40} height={40} className="skel-round" />
          <div className="skel-lines">
            <Skeleton width="55%" height={12} />
            <Skeleton width="75%" />
          </div>
        </div>
        <div className="group">
          {['30%', '24%', '36%', '26%', '32%', '28%'].map((w, i) => (
            <div key={i} className="cell">
              <Skeleton width={20} height={20} className="skel-icon" />
              <Skeleton width={w} height={12} />
            </div>
          ))}
        </div>
      </>
    );
  }
  const chips = (
    <div className="skel-chips">
      {[52, 78, 104, 80].map((w, i) => (
        <Skeleton key={i} width={w} height={36} className="skel-chip" />
      ))}
    </div>
  );
  return (
    <>
      {shape === 'search' ? <Skeleton height={44} className="skel-field" /> : null}
      {shape === 'segmented' ? <Skeleton height={36} className="skel-field" /> : chips}
      <div className="group">
        {LIST_ROWS.map(([a, b, c], i) => (
          <div key={i} className="item tall">
            <span className="skel-lines">
              <Skeleton width={a} height={12} />
              <Skeleton width={b} />
              <Skeleton width={c} />
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

/**
 * A phone screen while it loads, drawn the moment its tab is tapped: the real title (and the look of the top
 * bar's buttons) at once, grey blocks where the content will be. It covers the old screen down to the tab
 * bar. It is a picture only: hidden from screen readers, with nothing to focus or press (the caller
 * announces the loading in a live region that is always on the page).
 */
export function MobileScreenSkeleton({
  title,
  brand = false,
  actions,
  shape,
}: {
  title: ReactNode;
  brand?: boolean;
  /** How the top bar's buttons look (`span.ib` icons, not links). */
  actions?: ReactNode;
  shape: MobileSkeletonShape;
}) {
  return (
    <div className="app mob mob-skeleton" aria-hidden="true">
      <div className="mob-top">
        <div className="mob-brand">
          {brand ? <LogoTile size={26} /> : null}
          <span className={brand ? 'mob-h brand' : 'mob-h'}>{title}</span>
        </div>
        <div className="mob-actions">{actions}</div>
      </div>
      <div className={cx('mob-body', shape === 'home' ? 'hm-pbody' : 'dense')}>
        <div className="skel-screen">
          <SkeletonShape shape={shape} />
        </div>
      </div>
    </div>
  );
}

/** The detail screen's decision, pinned above the home indicator (replaces the tab bar). */
export function StickyActionBar({ children }: { children: ReactNode }) {
  return (
    <div className="actionbar" role="group" aria-label="Actions">
      {children}
    </div>
  );
}

/** Icon size and stroke for phone tabs and top-bar buttons. */
export const TAB_ICON_PROPS = { size: 21, strokeWidth: 1.8, 'aria-hidden': true } as const;
/** Phone top-bar buttons (search, notifications). */
export const TOP_ICON_PROPS = { size: 19, strokeWidth: 1.8, 'aria-hidden': true } as const;

/** A phone list: rows in one 12 px panel (design/screens/PhoneHome). */
export function MobileList({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div className="group" role={label ? 'list' : undefined} aria-label={label}>
      {children}
    </div>
  );
}

/** A phone row: icon square, title and meta, and a value or age on the right. */
export function MobileListItem({
  tile,
  title,
  meta,
  aside,
  href,
  tall = false,
}: {
  tile?: ReactNode;
  title: ReactNode;
  meta?: ReactNode;
  aside?: ReactNode;
  href?: string;
  /** Top-aligned 72 px rows with a second meta line (PhoneApprovals). */
  tall?: boolean;
}) {
  const body = (
    <>
      {tile}
      <span className="row-main">
        <span className="item-title">{title}</span>
        {meta ? <span className="meta">{meta}</span> : null}
      </span>
      {aside ? <span className="meta num item-aside">{aside}</span> : null}
    </>
  );
  const cls = cx('item', tall && 'tall');
  return href ? (
    <a href={href} className={cls}>
      {body}
    </a>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** A settings-style row: label, value and a chevron (design/screens/PhoneSettings, PhoneMore). */
export function Cell({
  icon,
  label,
  value,
  href,
  chevron = true,
}: {
  icon?: ReactNode;
  label: ReactNode;
  value?: ReactNode;
  href?: string;
  chevron?: boolean;
}) {
  const body = (
    <>
      {icon}
      <span style={{ flex: 1, minWidth: 0 }}>{label}</span>
      {value ? <span className="val">{value}</span> : null}
      {href && chevron ? (
        <ChevronRight size={16} strokeWidth={1.8} aria-hidden="true" className="chev" />
      ) : null}
    </>
  );
  return href ? (
    <a href={href} className="cell">
      {body}
    </a>
  ) : (
    <div className="cell">{body}</div>
  );
}
