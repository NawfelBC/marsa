import { Logo } from '@marsa/ui';
import type { ReactNode } from 'react';
import { plexArabic } from '../fonts-arabic';
import { SiteFooter } from './site-footer';

// The frame of the marketing site's text pages (privacy, terms, B94): the landing page's header and
// footer around one readable column.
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
    <div className={`l-page ${plexArabic.variable}`}>
      <header className="l-sec l-header">
        <a className="m-brand" href="/">
          <Logo size={20} bilingual className="en-on-phone" />
        </a>
        <div className="l-header-actions">
          <a className="m-btn m-btn--ghost" href="/">
            Home
          </a>
        </div>
      </header>
      <main className="l-main" id="main">
        <article className="l-sec l-legal">
          <h1 className="l-h2">{title}</h1>
          <p className="l-legal-date">
            Last updated <time dateTime={lastUpdated}>{date}</time>
          </p>
          {children}
        </article>
      </main>
      <SiteFooter />
    </div>
  );
}
