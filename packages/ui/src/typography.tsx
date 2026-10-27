import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from './cx';

type TextProps = HTMLAttributes<HTMLElement> & { children?: ReactNode };

export function Eyebrow({ className, ...props }: TextProps) {
  return <span className={cx('m-eyebrow', className)} {...props} />;
}

export function H1({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h1 className={cx('m-h1', className)} {...props} />;
}

export function H2({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h2 className={cx('m-h2', className)} {...props} />;
}

/** Card title. Renders an `h3` by default; pass `as="span"` where a heading would break the outline. */
export function H3({
  className,
  as: Tag = 'h3',
  ...props
}: HTMLAttributes<HTMLElement> & { as?: 'h3' | 'h4' | 'span' }) {
  return <Tag className={cx('m-h3', className)} {...props} />;
}

export function Sub({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cx('m-sub', className)} {...props} />;
}

/** Tabular numerals for numbers that line up or change live. */
export function Num({ className, ...props }: TextProps) {
  return <span className={cx('m-num', className)} {...props} />;
}

/** JetBrains Mono for identifiers that must be read character by character (containers, B/L numbers). */
export function Mono({ className, ...props }: TextProps) {
  return <span className={cx('m-mono', className)} {...props} />;
}

export function VisuallyHidden({ className, ...props }: TextProps) {
  return <span className={cx('m-sr', className)} {...props} />;
}

/** Highlighted source words the AI used (email or document text). */
export function Evidence({ className, ...props }: TextProps) {
  return <mark className={className} {...props} />;
}

/** A key as the keyboard shows it ("Esc", "↵"), in keyboard hints. */
export function Kbd({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return <kbd className={cx('m-kbd', className)} {...props} />;
}
