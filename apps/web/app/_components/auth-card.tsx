import { Brand, Card } from '@marsa/ui/legacy';
import type { ReactNode } from 'react';

/** Centred 400px card on the page background (08-design-system §11, "Login"). No background art. */
export function AuthCard({
  title,
  sub,
  children,
  footer,
}: {
  title: string;
  sub?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <main className="m-page" style={{ display: 'grid', placeItems: 'center', padding: '40px 16px' }}>
      <div style={{ width: '100%', maxWidth: 400, display: 'flex', flexDirection: 'column', gap: 18 }}>
        <Card>
          <div className="m-stack" style={{ gap: 20 }}>
            <Brand />
            <div className="m-stack" style={{ gap: 6 }}>
              <h1 className="m-h1" style={{ fontSize: 28 }}>
                {title}
              </h1>
              {sub ? <p className="m-sub">{sub}</p> : null}
            </div>
            {children}
          </div>
        </Card>
        {footer ? (
          <div style={{ textAlign: 'center', fontSize: 13, color: 'var(--faint)' }}>{footer}</div>
        ) : null}
      </div>
    </main>
  );
}

/** A plain-words notice inside the auth card (success or problem). */
export function AuthNotice({ tone, children }: { tone: 'ok' | 'crit' | 'info'; children: ReactNode }) {
  return (
    <div
      role={tone === 'crit' ? 'alert' : 'status'}
      className="m-inset"
      style={{
        padding: '12px 14px',
        fontSize: 13.5,
        color: tone === 'crit' ? 'var(--crit)' : tone === 'ok' ? 'var(--ok)' : 'var(--text-2)',
        background:
          tone === 'crit' ? 'var(--crit-tint)' : tone === 'ok' ? 'var(--ok-tint)' : 'var(--surface-2)',
      }}
    >
      {children}
    </div>
  );
}
