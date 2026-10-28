import type { CSSProperties, HTMLAttributes } from 'react';
import { cx } from './cx';

type Box = HTMLAttributes<HTMLElement> & {
  gap?: number;
  align?: CSSProperties['alignItems'];
  justify?: CSSProperties['justifyContent'];
  as?: 'div' | 'section' | 'ul' | 'ol' | 'header' | 'footer' | 'nav' | 'form';
};

/** A vertical flow with a fixed gap. */
export function Stack({ gap = 10, align, justify, as: Tag = 'div', className, style, ...props }: Box) {
  return (
    <Tag
      className={cx('stack', className)}
      style={{ gap, alignItems: align, justifyContent: justify, ...style }}
      {...props}
    />
  );
}

/** A wrapping horizontal row with a fixed gap. */
export function Cluster({
  gap = 10,
  align = 'center',
  justify,
  as: Tag = 'div',
  className,
  style,
  ...props
}: Box) {
  return (
    <Tag
      className={cx('cluster', className)}
      style={{ gap, alignItems: align, justifyContent: justify, ...style }}
      {...props}
    />
  );
}

/** Columns that fill the width, each at least `min` px. */
export function Grid({
  min = 250,
  gap = 16,
  className,
  style,
  ...props
}: HTMLAttributes<HTMLDivElement> & { min?: number; gap?: number }) {
  return (
    <div
      className={cx('grid', className)}
      style={{ gridTemplateColumns: `repeat(auto-fit, minmax(min(${min}px, 100%), 1fr))`, gap, ...style }}
      {...props}
    />
  );
}
