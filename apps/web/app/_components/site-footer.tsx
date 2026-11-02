import { Logo } from '@marsa/ui';
import { env } from '@/lib/server';
import { analyticsHost, appHref } from '@/lib/site-links';
import { SiteAnalytics } from './site-analytics';

// The marketing site's footer (design/screens/Landing), shared by the landing page and the legal pages. It
// also loads the visitor analytics, so they run on the marketing pages and nowhere in the app.
export function SiteFooter() {
  const year = new Date().getFullYear();
  const analyticsKey = env().POSTHOG_KEY;
  return (
    <>
      <footer className="site-foot">
        <div className="site-wrap site-foot-row">
          <span className="site-foot-owner">
            <a href="/" className="site-foot-brand">
              <Logo size={18} />
            </a>
            <span>© {year} Altys Enterprise L.L.C‑FZ · Dubai, United Arab Emirates</span>
          </span>
          <nav aria-label="Legal" className="site-foot-links">
            <a href="/privacy">Privacy</a>
            <a href="/terms">Terms</a>
            <a href={appHref('/login')}>Sign in</a>
          </nav>
        </div>
      </footer>
      {analyticsKey ? <SiteAnalytics projectKey={analyticsKey} apiHost={analyticsHost()} /> : null}
    </>
  );
}
