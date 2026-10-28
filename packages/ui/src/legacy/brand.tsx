import { cx } from './cx';

/** The orange circle with the two-wave mark (from the mockups). */
export function LogoMark({ size = 'md' }: { size?: 'md' | 'sm' }) {
  const glyph = size === 'md' ? 19 : 17;
  return (
    <span className="m-logo">
      <svg
        width={glyph}
        height={glyph}
        viewBox="0 0 24 24"
        fill="none"
        stroke="#16171A"
        strokeWidth={size === 'md' ? 2.6 : 2.7}
        strokeLinecap="round"
        aria-hidden="true"
      >
        <path d="M3 12c3 0 3-3 6-3s3 3 6 3 3-3 6-3" />
        <path d="M3 17c3 0 3-3 6-3s3 3 6 3 3-3 6-3" opacity=".55" />
      </svg>
    </span>
  );
}

/** Logo plus the "Marsa" wordmark; a link to Mission Control when `href` is given. */
export function Brand({
  href,
  size = 'md',
  className,
}: {
  href?: string;
  size?: 'md' | 'sm';
  className?: string;
}) {
  const content = (
    <>
      <LogoMark size={size} />
      Marsa
    </>
  );
  return href ? (
    <a className={cx('m-brand', className)} href={href}>
      {content}
    </a>
  ) : (
    <span className={cx('m-brand', className)}>{content}</span>
  );
}
