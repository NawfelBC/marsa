import type { CSSProperties, HTMLAttributes } from 'react';
import { cx } from './cx';

// Layout-only helpers that replace the mockups' inline flex/grid styles. They never set colours.

type Gap = 0 | 2 | 4 | 6 | 8 | 10 | 12 | 14 | 16 | 18 | 20 | 22 | 24;

interface FlexProps extends HTMLAttributes<HTMLElement> {
  gap?: Gap;
  align?: CSSProperties['alignItems'];
  justify?: CSSProperties['justifyContent'];
  as?: 'div' | 'section' | 'header' | 'footer' | 'nav';
}

export function Stack({ gap = 10, align, justify, as: Tag = 'div', className, style, ...props }: FlexProps) {
  return (
    <Tag
      className={cx('m-stack', className)}
      style={{ gap, alignItems: align, justifyContent: justify, ...style }}
      {...props}
    />
  );
}

export function Cluster({
  gap = 10,
  align,
  justify,
  as: Tag = 'div',
  className,
  style,
  ...props
}: FlexProps) {
  return (
    <Tag
      className={cx('m-cluster', className)}
      style={{ gap, alignItems: align, justifyContent: justify, ...style }}
      {...props}
    />
  );
}

/** Auto-fit grid that reflows without breakpoints (08-design-system §4). */
export function Grid({
  min = 250,
  gap = 16,
  className,
  style,
  ...props
}: HTMLAttributes<HTMLDivElement> & { min?: number; gap?: Gap }) {
  return (
    <div
      className={cx('m-grid', className)}
      style={{ gridTemplateColumns: `repeat(auto-fit, minmax(min(${min}px, 100%), 1fr))`, gap, ...style }}
      {...props}
    />
  );
}
