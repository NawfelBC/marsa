import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from './cx';

export interface CardProps extends HTMLAttributes<HTMLElement> {
  /** Adds the kit's 22px padding (default true). */
  padded?: boolean;
  /** The single orange glow: at most one card per screen (08-design-system §1). */
  glow?: boolean;
  as?: 'div' | 'section' | 'article' | 'aside';
}

export function Card({ padded = true, glow = false, as: Tag = 'div', className, ...props }: CardProps) {
  return <Tag className={cx('m-card', padded && 'm-pad', glow && 'm-glow', className)} {...props} />;
}

export interface CardHeaderProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  title: ReactNode;
  /** Heading level of the title (default h2). */
  titleAs?: 'h2' | 'h3' | 'span';
  subtitle?: ReactNode;
  action?: ReactNode;
}

export function CardHeader({
  title,
  titleAs = 'h2',
  subtitle,
  action,
  className,
  ...props
}: CardHeaderProps) {
  const Title = titleAs;
  return (
    <div className={cx('m-head', className)} {...props}>
      <div className="m-stack" style={{ gap: 4, minWidth: 0 }}>
        <Title className={titleAs === 'h2' ? 'm-h2' : 'm-h3'}>{title}</Title>
        {subtitle ? <span className="m-desc">{subtitle}</span> : null}
      </div>
      {action}
    </div>
  );
}

/** A surface-2 block inside a card (e.g. a draft reply). */
export function Inset({
  className,
  padded = true,
  style,
  ...props
}: HTMLAttributes<HTMLDivElement> & { padded?: boolean }) {
  return (
    <div
      className={cx('m-inset', className)}
      style={padded ? { padding: '14px 16px', ...style } : style}
      {...props}
    />
  );
}

export function Divider({ className }: { className?: string }) {
  return <hr className={cx('m-divider', className)} />;
}
