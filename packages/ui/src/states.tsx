import type { ReactNode } from 'react';
import { cx } from './cx';

// Every screen has the same three states (design/screens/States): empty says what will appear and the one
// thing to do; loading keeps the layout still with grey blocks; an error says what failed in plain words,
// gives a short trace code and offers Retry.

export function EmptyState({
  title,
  children,
  action,
  icon,
  tone,
  className,
}: {
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
  /** `ok` for "All caught up". */
  tone?: 'ok' | 'crit';
  className?: string;
}) {
  return (
    <div className={cx('empty', className)}>
      {icon ? <span className={cx('eico', tone)}>{icon}</span> : null}
      <strong className="empty-title">{title}</strong>
      {children ? <span className="meta empty-text">{children}</span> : null}
      {action ? <div className="empty-actions">{action}</div> : null}
    </div>
  );
}

export function ErrorState({
  title = "This couldn't be loaded",
  children = 'Something went wrong on our side. Your data is safe. Try again, or send the trace code to your Marsa operator.',
  traceCode,
  action,
  icon,
}: {
  title?: ReactNode;
  children?: ReactNode;
  traceCode?: string;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="empty" role="alert">
      {icon ? <span className="eico crit">{icon}</span> : null}
      <strong className="empty-title">{title}</strong>
      <span className="meta empty-text">{children}</span>
      {traceCode ? <span className="mono c-muted">Trace {traceCode}</span> : null}
      {action ? <div className="empty-actions">{action}</div> : null}
    </div>
  );
}

/** An inline notice (an integration that needs attention, a slower crew): icon square, title, text, actions. */
export function Notice({
  icon,
  tone = 'muted',
  title,
  children,
  actions,
  traceCode,
  className,
}: {
  icon: ReactNode;
  tone?: 'warn' | 'crit' | 'info' | 'ok' | 'muted';
  title: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  traceCode?: string;
  className?: string;
}) {
  return (
    <div className={cx('panel notice', className)} role={tone === 'crit' ? 'alert' : 'status'}>
      <span className={cx('notice-ico', tone)}>{icon}</span>
      <div className="notice-body">
        <strong>{title}</strong>
        {children ? <span className="notice-text">{children}</span> : null}
        {traceCode ? <span className="mono c-muted">Trace {traceCode}</span> : null}
        {actions ? <div className="notice-actions">{actions}</div> : null}
      </div>
    </div>
  );
}

/** A grey block standing in for text while it loads. */
export function Skeleton({
  width = '100%',
  height = 10,
  className,
}: {
  width?: number | string;
  height?: number;
  className?: string;
}) {
  return <span className={cx('skel', className)} style={{ width, height }} aria-hidden="true" />;
}

/** Placeholder rows for a list that is loading (the approvals queue's dot and two lines). */
export function LoadingRows({ rows = 4, label = 'Loading' }: { rows?: number; label?: string }) {
  const widths = [
    [70, 45],
    [60, 50],
    [75, 40],
    [55, 35],
  ];
  return (
    <div role="status" aria-busy="true" aria-label={label} className="loading-rows">
      {Array.from({ length: rows }, (_, i) => {
        const [a, b] = widths[i % widths.length] ?? [60, 40];
        return (
          <div key={i} className="loading-row">
            <span className="loading-dot" />
            <div>
              <Skeleton width={`${a}%`} />
              <Skeleton width={`${b}%`} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
