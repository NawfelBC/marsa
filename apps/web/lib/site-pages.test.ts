import { describe, expect, it } from 'vitest';
import { robotsFor, SITE_PAGES, sitemapFor } from './site-pages';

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
