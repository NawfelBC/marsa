import type { ReactNode } from 'react';
import { cx, type Tone } from './cx';

/**
 * The one map from what a status means to its colour (DECISIONS UI11), used by StatusDot and Badge on every
 * page. Pages pass the state's meaning as a tone (core's ChipTone); only this map decides how it looks:
 * - `crit`, blocked or wrong (a mismatch, a missing invoice): red;
 * - `accent`, needs you (waiting for your decision), and `warn`, a warning: orange;
 * - `ok`, done (delivered, every check passed): green;
 * - `info`, on track or waiting on someone else (sent, booked), and `muted`, not started: grey.
 * Blue is for links only (--link), so a status never looks clickable.
 */
export const STATUS_COLOUR: Readonly<Record<Tone, Tone>> = {
  crit: 'crit',
  accent: 'warn',
  warn: 'warn',
  ok: 'ok',
  info: 'muted',
  muted: 'muted',
};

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
    <span className={cx('st', `c-${STATUS_COLOUR[tone]}`, className)}>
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
  return <span className={cx('badge', `b-${STATUS_COLOUR[tone]}`, className)}>{children}</span>;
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
