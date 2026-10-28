import type { HTMLAttributes } from 'react';
import { cx } from './cx';

type Text = HTMLAttributes<HTMLElement>;

/** Numbers that line up or change: tabular figures. */
export function Num({ className, ...props }: Text) {
  return <span className={cx('num', className)} {...props} />;
}

/** Geist Mono, only for identifiers read character by character (containers, B/L numbers, trace codes). */
export function Mono({ className, ...props }: Text) {
  return <span className={cx('mono', className)} {...props} />;
}

/** The words a value was read from, highlighted in the source text. */
export function Evidence({ className, ...props }: Text) {
  return <mark className={className} {...props} />;
}

export function Meta({ className, ...props }: Text) {
  return <span className={cx('meta', className)} {...props} />;
}

export function VisuallyHidden({ className, ...props }: Text) {
  return <span className={cx('sr-only', className)} {...props} />;
}
