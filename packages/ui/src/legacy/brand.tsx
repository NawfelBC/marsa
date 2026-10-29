import { Logo, LogoTile } from '../logo';
import { cx } from './cx';

// The old kit's brand, kept until its last frame is removed; it shows the current logo (../logo.tsx).

export function LogoMark({ size = 'md' }: { size?: 'md' | 'sm' }) {
  return <LogoTile size={size === 'md' ? 34 : 32} />;
}

/** The logo lockup; a link to Mission Control when `href` is given. */
export function Brand({
  href,
  size = 'md',
  className,
}: {
  href?: string;
  size?: 'md' | 'sm';
  className?: string;
}) {
  const content = <Logo size={size === 'md' ? 20 : 17} />;
  return href ? (
    <a className={cx('m-brand', className)} href={href}>
      {content}
    </a>
  ) : (
    <span className={cx('m-brand', className)}>{content}</span>
  );
}
