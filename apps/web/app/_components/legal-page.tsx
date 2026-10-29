import type { ReactNode } from 'react';
import { plexArabic } from '../fonts-arabic';
import { SiteFooter } from './site-footer';
import { SiteHeader } from './site-header';

// The frame of the marketing site's text pages (privacy, terms, B94): the landing page's header and
// footer around one readable column (design/IMPLEMENTATION.md §3).
export function LegalPage({
  title,
  lastUpdated,
  children,
}: {
  title: string;
  /** YYYY-MM-DD (lib/site-pages.ts), shown as "27 October 2026". */
  lastUpdated: string;
  children: ReactNode;
}) {
  const date = new Date(`${lastUpdated}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return (
    <div className={`site ${plexArabic.variable}`}>
      <SiteHeader onLanding={false} />
      <main id="main">
        <article className="site-wrap site-legal">
          <h1 className="site-h2">{title}</h1>
          <p className="site-legal-date">
            Last updated <time dateTime={lastUpdated}>{date}</time>
          </p>
          {children}
        </article>
      </main>
      <SiteFooter />
    </div>
  );
}
