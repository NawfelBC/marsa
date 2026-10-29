import type { CSSProperties } from 'react';
import { cx } from './cx';

// The Marsa logo ("Breakwater", docs/08-design-system.md §12): a harbour seen from above, the sea wall
// open at the lower right and a ship (the accent dot) safe inside. The geometry is the master 48 × 48 mark;
// never rotate it, recolour the dot or close the gap. The static files (favicons, app icons, outlined SVGs)
// are rendered from the same geometry by scripts/brand/export-icons.mjs.

const WALL = 'M28.45 36.22A13 13 0 1 1 37 24';
// A `fill="var(...)"` attribute is not resolved reliably; a style is.
const DOT: CSSProperties = { fill: 'var(--accent)' };

/** The mark alone. The wall takes the text colour (currentColor); the dot is always the accent. */
export function LogoMark({
  size = 24,
  title,
  className,
}: {
  size?: number;
  title?: string;
  className?: string;
}) {
  return (
    <svg
      className={cx('logo-mark', className)}
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      {...(title ? { role: 'img', 'aria-label': title } : { 'aria-hidden': true })}
    >
      <path d={WALL} stroke="currentColor" strokeWidth={5} strokeLinecap="round" />
      <circle cx={24} cy={24} r={4} style={DOT} />
    </svg>
  );
}

function Tile({ size, round, className }: { size: number; round: boolean; className?: string }) {
  return (
    <span
      className={cx('logo-tile', className)}
      style={{ width: size, height: size, borderRadius: round ? '50%' : Number((size * 0.23).toFixed(2)) }}
      aria-hidden="true"
    >
      <LogoMark size={(size * 2) / 3} />
    </span>
  );
}

/** The app-icon tile: the mark at 2/3 on --ink, which inverts in the dark theme so it shows on the sidebar. */
export function LogoTile({ size = 24, className }: { size?: number; className?: string }) {
  return <Tile size={size} round={false} className={className} />;
}

/** The tile as a circle, for chat avatars. */
export function LogoAvatar({ size = 36, className }: { size?: number; className?: string }) {
  return <Tile size={size} round className={className} />;
}

/**
 * The lockup: mark + `marsa` at font size `size` (mark = size, gap = 0.27 × size). `bilingual` adds a
 * divider and مرسى in IBM Plex Sans Arabic, which the page loads (`--font-arabic`, apps/web/app/fonts-arabic.ts).
 */
export function Logo({
  size = 20,
  bilingual = false,
  className,
}: {
  size?: number;
  bilingual?: boolean;
  className?: string;
}) {
  const tracking = size >= 32 ? -0.05 : -0.04;
  return (
    <span
      className={cx('logo', className)}
      role="img"
      aria-label="Marsa"
      style={
        {
          fontSize: size,
          gap: Number((size * 0.27).toFixed(2)),
          '--logo-tracking': `${tracking}em`,
        } as CSSProperties
      }
    >
      <LogoMark size={size} />
      <span className="logo-word" aria-hidden="true">
        marsa
      </span>
      {bilingual ? (
        <>
          <span className="logo-sep" aria-hidden="true" />
          <span className="logo-ar" lang="ar" dir="rtl" aria-hidden="true">
            مرسى
          </span>
        </>
      ) : null}
    </span>
  );
}
