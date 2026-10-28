import type { ReactNode } from 'react';
import { cx, type Tone } from './cx';

/**
 * A status as a coloured dot and a word. Only blocking problems (`crit`) colour the word; every other tone
 * keeps it neutral (design/IMPLEMENTATION.md §5).
 */
export function StatusDot({
  tone,
  children,
  className,
}: {
  tone: Tone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span className={cx('st', `c-${tone}`, className)}>
      <i aria-hidden="true" />
      {children}
    </span>
  );
}

/** A tinted badge: kept for the one status that matters in a page header. */
export function Badge({
  tone = 'muted',
  children,
  className,
}: {
  tone?: Tone;
  children: ReactNode;
  className?: string;
}) {
  return <span className={cx('badge', `b-${tone}`, className)}>{children}</span>;
}

/** The accent count next to a nav item or tab ("7 waiting for you"). Hidden at zero. */
export function CountBadge({
  count,
  label,
  className,
}: {
  count: number;
  label?: string;
  className?: string;
}) {
  if (count <= 0) return null;
  return (
    <>
      <span className={cx('count', className)} aria-hidden={label ? true : undefined}>
        {count > 99 ? '99+' : count}
      </span>
      {label ? <span className="sr-only">, {label}</span> : null}
    </>
  );
}
