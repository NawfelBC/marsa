import { Check, TriangleAlert, X } from 'lucide-react';
import type { HTMLAttributes, ReactNode } from 'react';
import { cx, type Tone } from './cx';
import { ICON_STROKE } from './icons';

export interface ChipProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: Tone;
  /** Leading status dot. Status is never shown by colour alone: the chip always has text. */
  dot?: boolean;
  children: ReactNode;
}

export function Chip({ tone = 'muted', dot = false, className, children, ...props }: ChipProps) {
  return (
    <span className={cx('m-chip', `m-chip--${tone}`, className)} {...props}>
      {dot ? <i aria-hidden="true" /> : null}
      {children}
    </span>
  );
}

export interface IconTileProps {
  tone?: Tone;
  size?: 'md' | 'lg';
  children: ReactNode;
  /** Accessible name when the tile carries meaning on its own; omit for decorative tiles. */
  label?: string;
  className?: string;
}

/** 40px (52px large) rounded square holding a crew-role or object icon. */
export function IconTile({ tone = 'muted', size = 'md', children, label, className }: IconTileProps) {
  return (
    <span
      className={cx(
        'm-tile',
        tone !== 'muted' && `m-tile--${tone}`,
        size === 'lg' && 'm-tile--lg',
        className,
      )}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {children}
    </span>
  );
}

export function Dot({ tone = 'muted', label }: { tone?: Tone; label?: string }) {
  return (
    <span
      className={cx('m-dot', `m-dot--${tone}`)}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  );
}

export type CheckStatus = 'pass' | 'warn' | 'fail';

const CHECK_ICONS = { pass: Check, warn: TriangleAlert, fail: X } as const;
const CHECK_LABELS = { pass: 'Passed', warn: 'Needs a check', fail: 'Failed' } as const;

/** One check result: icon plus text, so the status never depends on colour alone. */
export function CheckLine({ status, children }: { status: CheckStatus; children: ReactNode }) {
  const Glyph = CHECK_ICONS[status];
  return (
    <div className={cx('m-check', `m-check--${status}`)}>
      <Glyph size={16} strokeWidth={status === 'pass' ? 2.4 : ICON_STROKE} aria-hidden="true" />
      <span>
        <span className="m-sr">{CHECK_LABELS[status]}: </span>
        {children}
      </span>
    </div>
  );
}
