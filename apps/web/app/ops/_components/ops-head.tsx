import type { ReactNode } from 'react';

/**
 * A console page's header (design/screens/Ops*): the title with its context on the same baseline
 * ("Overview · All tenants · last 24 h · Asia/Dubai"), actions on the right.
 */
export function OpsHead({
  title,
  meta,
  actions,
  above,
}: {
  title: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  /** Breadcrumbs on a detail page. */
  above?: ReactNode;
}) {
  return (
    <header className="ops-head">
      {above}
      <div className="ops-head-row">
        <div className="ops-head-title">
          <h1>{title}</h1>
          {meta ? <span className="meta">{meta}</span> : null}
        </div>
        {actions ? <div className="ops-head-actions">{actions}</div> : null}
      </div>
    </header>
  );
}

/** The quiet "Offline demo mode" badge the console shows wherever the demo answers from recordings. */
export function OfflineBadge() {
  return (
    <span className="badge b-warn">
      <i className="badge-dot" aria-hidden="true" />
      Offline demo mode
    </span>
  );
}
