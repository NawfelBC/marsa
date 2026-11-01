import type { MetadataRoute } from 'next';
import type { HostKind } from './host-routing';

// The public marketing pages (B94): the sitemap lists them, the legal pages show their date, and
// robots.txt depends on the host. Change a page's date when its content changes.

export const LEGAL_LAST_UPDATED = '2026-10-28';

export const SITE_PAGES: ReadonlyArray<{ path: string; lastModified: string }> = [
  { path: '/', lastModified: '2026-10-27' },
  { path: '/privacy', lastModified: LEGAL_LAST_UPDATED },
  { path: '/terms', lastModified: LEGAL_LAST_UPDATED },
];

/**
 * The marketing host is open to crawlers and names its sitemap. The app host is never indexed, and
 * neither is a single-host server (development, tests, the local demo).
 */
export function robotsFor(kind: HostKind, marketingOrigin: string): MetadataRoute.Robots {
  if (kind !== 'marketing') return { rules: { userAgent: '*', disallow: '/' } };
  return { rules: { userAgent: '*', allow: '/' }, sitemap: `${marketingOrigin}/sitemap.xml` };
}

export function sitemapFor(kind: HostKind, marketingOrigin: string): MetadataRoute.Sitemap {
  if (kind !== 'marketing') return [];
  return SITE_PAGES.map((page) => ({
    url: `${marketingOrigin}${page.path}`,
    lastModified: page.lastModified,
  }));
}

/**
 * The landing page's JSON-LD. Google takes the site name shown above each result from the WebSite
 * entry (without it, results read "usemarsa.com"), and links the brand to the logo from Organization.
 */
export function structuredDataFor(marketingOrigin: string) {
  const home = `${marketingOrigin}/`;
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': `${home}#website`,
        name: 'Marsa',
        url: home,
        publisher: { '@id': `${home}#organization` },
      },
      {
        '@type': 'Organization',
        '@id': `${home}#organization`,
        name: 'Marsa',
        url: home,
        logo: `${marketingOrigin}/brand/icon-512.png`,
      },
    ],
  };
}

/** JSON for a `<script type="application/ld+json">`, with "<" escaped so no value can end the element. */
export function structuredDataScript(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}
