import { CircleAlert } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { cx } from './cx';
import { ICON_STROKE } from './icons';
import { IconTile } from './status';

/** Empty state: the fact plus the next step, inside the normal card (08-design-system §10). */
export function EmptyState({
  title,
  children,
  action,
  icon,
}: {
  title?: ReactNode;
  children: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="m-state">
      {icon ? <IconTile>{icon}</IconTile> : null}
      <div className="m-state-main">
        {title ? <span className="m-state-title">{title}</span> : null}
        <span className="m-state-text">{children}</span>
        {action ? <div className="m-state-action">{action}</div> : null}
      </div>
    </div>
  );
}

/** Inline error: what failed in plain words, a retry action, and the trace reference for support. */
export function ErrorState({
  title = "This couldn't be loaded",
  children,
  traceCode,
  action,
}: {
  title?: ReactNode;
  children?: ReactNode;
  traceCode?: string;
  action?: ReactNode;
}) {
  return (
    <div className="m-state" role="alert">
      <IconTile tone="crit">
        <CircleAlert size={18} strokeWidth={ICON_STROKE} aria-hidden="true" />
      </IconTile>
      <div className="m-state-main">
        <span className="m-state-title">{title}</span>
        {children ? <span className="m-state-text">{children}</span> : null}
        {action ? <div className="m-state-action">{action}</div> : null}
        {traceCode ? <span className="m-state-trace m-mono">Reference: {traceCode}</span> : null}
      </div>
    </div>
  );
}

/** Skeleton block in surface-2; appears only after 150 ms so fast loads don't flash. */
export function Skeleton({
  width = '100%',
  height = 16,
  radius,
  className,
}: {
  width?: CSSProperties['width'];
  height?: CSSProperties['height'];
  radius?: number;
  className?: string;
}) {
  return (
    <span
      className={cx('m-skeleton', className)}
      style={{ width, height, borderRadius: radius }}
      aria-hidden="true"
    />
  );
}

/** Loading placeholder shaped like list rows. */
export function LoadingRows({
  rows = 4,
  height = 64,
  label = 'Loading',
}: {
  rows?: number;
  height?: number;
  label?: string;
}) {
  return (
    <div className="m-stack" style={{ gap: 10 }} role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} height={height} radius={14} />
      ))}
    </div>
  );
}
