import { LogoMark } from '@marsa/ui';
import type { ReactNode } from 'react';

/**
 * A whole page that could not be shown (design/screens/States "Detail · error"): the brand, then one
 * centred panel with the icon, a heading in plain words, the trace code and the way out.
 */
export function StatePage({
  icon,
  title,
  children,
  traceCode,
  actions,
  alert = false,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
  traceCode?: string;
  actions: ReactNode;
  /** Announced at once (a failure), rather than read as a page (not found). */
  alert?: boolean;
}) {
  return (
    <div className="app state-page">
      <a href="/" className="auth-brand state-brand">
        <LogoMark size={26} />
        Marsa
      </a>
      <main className="state-main">
        <div className="panel empty" role={alert ? 'alert' : undefined}>
          <span className={alert ? 'eico crit' : 'eico'}>{icon}</span>
          <h1 className="empty-title">{title}</h1>
          <p className="meta empty-text">{children}</p>
          {traceCode ? <span className="mono c-muted">Trace {traceCode}</span> : null}
          <div className="empty-actions">{actions}</div>
        </div>
      </main>
    </div>
  );
}
