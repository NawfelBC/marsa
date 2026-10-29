import { DATA_LOCATION_STATEMENT } from '@marsa/core/copy';
import { LogoMark, ThemeToggle } from '@marsa/ui';
import { Lock } from 'lucide-react';
import type { ReactNode } from 'react';
import { env } from '@/lib/server';
import { requestTheme } from '@/lib/theme';

export { AuthNotice } from './auth-notice';

/**
 * The sign-in family's page (design/screens/Login, PhoneLogin): the brand and theme switch on top, a 380 px
 * column in the middle, where the data is kept and the legal links at the foot. On a phone the brand moves
 * above the title and the foot keeps the data line only.
 */
export async function AuthFrame({
  title,
  sub,
  phoneSub,
  children,
  after,
}: {
  title: string;
  sub?: ReactNode;
  /** The phone's shorter line under the title, when it differs (Login). */
  phoneSub?: ReactNode;
  children: ReactNode;
  /** A line under the form: "Back to sign in", "New here? …". */
  after?: ReactNode;
}) {
  const theme = await requestTheme();
  const contact = env().SITE_CONTACT_EMAIL;
  return (
    <div className="app auth">
      <header className="auth-top">
        <a href="/" className="auth-brand">
          <LogoMark size={26} />
          Marsa
        </a>
        <ThemeToggle initial={theme} />
      </header>
      <main className="auth-main">
        <div className="auth-col">
          <div className="auth-head">
            <span className="auth-mark">
              <LogoMark size={40} />
            </span>
            <h1>{title}</h1>
            {sub ? (
              <p className={phoneSub ? 'only-desktop' : undefined}>{sub}</p>
            ) : null}
            {phoneSub ? <p className="only-mobile">{phoneSub}</p> : null}
          </div>
          {children}
          {after ? <p className="meta auth-after">{after}</p> : null}
        </div>
      </main>
      <footer className="auth-foot">
        <span className="meta auth-data">
          <Lock size={14} strokeWidth={1.8} aria-hidden />
          {DATA_LOCATION_STATEMENT}
        </span>
        <span className="meta auth-links">
          <a href="/privacy">Privacy</a>
          <a href="/terms">Terms</a>
          <a href={`mailto:${contact}`}>{contact}</a>
        </span>
      </footer>
    </div>
  );
}

/** Microsoft's four squares, drawn in the text colour (no brand colours). */
export function MicrosoftMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="2" y="2" width="9" height="9" />
      <rect x="13" y="2" width="9" height="9" />
      <rect x="2" y="13" width="9" height="9" />
      <rect x="13" y="13" width="9" height="9" />
    </svg>
  );
}
