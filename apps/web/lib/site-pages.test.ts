import { describe, expect, it } from 'vitest';
import { robotsFor, SITE_PAGES, sitemapFor, structuredDataFor, structuredDataScript } from './site-pages';

const ORIGIN = 'https://usemarsa.com';

describe('robotsFor', () => {
  it('opens the marketing host and names its sitemap', () => {
    expect(robotsFor('marketing', ORIGIN)).toEqual({
      rules: { userAgent: '*', allow: '/' },
      sitemap: 'https://usemarsa.com/sitemap.xml',
    });
  });

  it.each(['app', 'single'] as const)('closes the %s host to every crawler', (kind) => {
    expect(robotsFor(kind, ORIGIN)).toEqual({ rules: { userAgent: '*', disallow: '/' } });
  });
});

describe('sitemapFor', () => {
  it('lists the home page and the legal pages with their dates on the marketing host', () => {
    expect(sitemapFor('marketing', ORIGIN)).toEqual([
      { url: 'https://usemarsa.com/', lastModified: SITE_PAGES[0]!.lastModified },
      { url: 'https://usemarsa.com/privacy', lastModified: SITE_PAGES[1]!.lastModified },
      { url: 'https://usemarsa.com/terms', lastModified: SITE_PAGES[2]!.lastModified },
    ]);
  });

  it('lists nothing on the app host', () => {
    expect(sitemapFor('app', ORIGIN)).toEqual([]);
  });

  it('every date is a real calendar date', () => {
    for (const page of SITE_PAGES)
      expect(new Date(page.lastModified).toISOString()).toContain(page.lastModified);
  });
});

describe('structuredDataFor', () => {
  const data = structuredDataFor(ORIGIN);

  it('names the site Marsa, so results show the brand rather than the domain', () => {
    expect(data['@graph']).toContainEqual({
      '@type': 'WebSite',
      '@id': 'https://usemarsa.com/#website',
      name: 'Marsa',
      url: 'https://usemarsa.com/',
      publisher: { '@id': 'https://usemarsa.com/#organization' },
    });
  });

  it('describes the organisation with an absolute logo on the marketing host', () => {
    expect(data['@graph']).toContainEqual({
      '@type': 'Organization',
      '@id': 'https://usemarsa.com/#organization',
      name: 'Marsa',
      url: 'https://usemarsa.com/',
      logo: 'https://usemarsa.com/brand/icon-512.png',
    });
  });
});

describe('structuredDataScript', () => {
  it('escapes "<" so a value can never close the script element', () => {
    const script = structuredDataScript({ name: '</script><script>alert(1)</script>' });
    expect(script).not.toContain('<');
    expect(JSON.parse(script)).toEqual({ name: '</script><script>alert(1)</script>' });
  });
});
