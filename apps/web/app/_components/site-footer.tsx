import { Logo } from '@marsa/ui';
import { env } from '@/lib/server';
import { SiteAnalytics } from './site-analytics';

// The marketing site's footer (design/screens/site), shared by the landing page and the legal pages. It
// also loads the visitor analytics, so they run on the marketing pages and nowhere in the app.
export function SiteFooter() {
  const year = new Date().getFullYear();
  const analyticsKey = env().POSTHOG_KEY;
  return (
    <>
      <footer
        className="l-sec"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '16px',
          justifyContent: 'space-between',
          alignItems: 'center',
          fontSize: '13px',
          color: 'var(--faint)',
          paddingTop: '8px',
        }}
      >
        <a className="m-brand" href="/">
          <Logo size={18} bilingual />
        </a>
        <span>© {year} Altys Enterprise L.L.C‑FZ · Dubai, United Arab Emirates</span>
        <nav aria-label="Legal" style={{ display: 'flex', gap: '18px' }}>
          <a className="l-navlink" href="/privacy" style={{ fontSize: '13px' }}>
            Privacy
          </a>
          <a className="l-navlink" href="/terms" style={{ fontSize: '13px' }}>
            Terms
          </a>
          {/* Not in the mockup: the way in for client teams and operators. */}
          <a className="l-navlink" href="/login" style={{ fontSize: '13px' }}>
            Sign in
          </a>
        </nav>
      </footer>
      {analyticsKey ? <SiteAnalytics projectKey={analyticsKey} /> : null}
    </>
  );
}
