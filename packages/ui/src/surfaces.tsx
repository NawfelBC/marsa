import { ChevronRight } from 'lucide-react';
import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from './cx';

/** A bordered panel: only where content needs grouping (lines and spacing do the rest). */
export function Panel({
  padded = false,
  as: Tag = 'div',
  className,
  ...props
}: HTMLAttributes<HTMLElement> & { padded?: boolean; as?: 'div' | 'section' | 'article' | 'aside' }) {
  return <Tag className={cx('panel', padded && 'pad', className)} {...props} />;
}

/**
 * A titled block of a page (design/screens/Main: "Waiting for you 7 · All approvals"). The title is the
 * section's accessible name.
 */
export function Section({
  title,
  count,
  action,
  children,
  className,
  level = 'h2',
}: {
  title: ReactNode;
  /** A quiet number after the title. */
  count?: number;
  /** A link or button on the right ("All approvals"). */
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  /** `h3` inside a page whose sections sit under an h2 (a decision's evidence). */
  level?: 'h2' | 'h3';
}) {
  const Heading = level;
  // Named by its title, without ids: a route renders the desktop and phone layouts at once.
  return (
    <section className={cx('sec', className)} aria-label={typeof title === 'string' ? title : undefined}>
      <div className="sec-head">
        <div>
          <Heading className="h2">{title}</Heading>
          {count !== undefined ? <span className="meta num">{count}</span> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** The page's header: meta line, title, subtitle, and actions on the right. */
export function PageHeader({
  eyebrow,
  title,
  sub,
  actions,
  badge,
  className,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  sub?: ReactNode;
  actions?: ReactNode;
  /** The one key status of the page, next to the title. */
  badge?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cx('page-head', className)}>
      <div className="page-head-text">
        {eyebrow ? <span className="meta">{eyebrow}</span> : null}
        <div className="page-head-title">
          <h1 className="h1">{title}</h1>
          {badge}
        </div>
        {sub ? <p className="page-sub">{sub}</p> : null}
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </header>
  );
}

export function Divider({ className }: { className?: string }) {
  return <hr className={cx('divider', className)} />;
}

/** Where a detail page sits: "Shipments › KCS-10318" (the last item is the page itself). */
export function Breadcrumbs({ items }: { items: Array<{ label: ReactNode; href?: string }> }) {
  return (
    <nav aria-label="Breadcrumb" className="crumbs">
      {items.map((item, i) => {
        const last = i === items.length - 1;
        return (
          <span key={i} className="crumb">
            {item.href && !last ? (
              <a href={item.href}>{item.label}</a>
            ) : (
              <span aria-current={last ? 'page' : undefined}>{item.label}</span>
            )}
            {last ? null : <ChevronRight size={12} strokeWidth={2} aria-hidden="true" />}
          </span>
        );
      })}
    </nav>
  );
}
