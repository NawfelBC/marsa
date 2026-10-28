import type { ReactNode } from 'react';
import { cx } from './cx';
import { LogoMark } from './shell';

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
        {brand ? <LogoMark size={26} /> : null}
        <span className="mob-h">{title}</span>
      </div>
      <div className="mob-actions">{actions}</div>
    </header>
  );
}

export function MobileBody({ children, detail = false }: { children: ReactNode; detail?: boolean }) {
  return <main className={cx('mob-body', detail && 'detail')}>{children}</main>;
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
export function TabBar({ items, label = 'Main' }: { items: TabBarItem[]; label?: string }) {
  return (
    <nav className="tabbar" aria-label={label}>
      {items.map((t) => (
        <a
          key={t.key}
          href={t.href}
          className={cx('tab', t.active && 'on')}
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
