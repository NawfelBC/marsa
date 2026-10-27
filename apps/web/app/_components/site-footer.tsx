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
        <a className="m-brand" href="/" style={{ fontSize: '17px' }}>
          <span className="m-logo" style={{ width: '28px', height: '28px', boxShadow: 'none' }}>
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#16171A"
              strokeWidth="2.8"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M3 12c3 0 3-3 6-3s3 3 6 3 3-3 6-3" />
              <path d="M3 17c3 0 3-3 6-3s3 3 6 3 3-3 6-3" opacity=".55" />
            </svg>
          </span>
          Marsa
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
