import type { ReactNode } from 'react';

/** A plain-words notice above the form (success or problem). */
export function AuthNotice({ tone, children }: { tone: 'ok' | 'crit' | 'info'; children: ReactNode }) {
  return (
    <div role={tone === 'crit' ? 'alert' : 'status'} className={`auth-note ${tone}`}>
      {children}
    </div>
  );
}
