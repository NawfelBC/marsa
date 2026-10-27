import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { containerAppHosts, hostKind } from '@/lib/host-routing';
import { env } from '@/lib/server';
import { sitemapFor } from '@/lib/site-pages';

// The marketing pages, on the marketing host only (B94); the app host lists nothing.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const e = env();
  const kind = hostKind({
    host: (await headers()).get('host'),
    appUrl: e.APP_URL,
    marketingUrl: e.MARKETING_URL,
    extraAppHosts: containerAppHosts(process.env),
  });
  return sitemapFor(kind, new URL(e.MARKETING_URL ?? e.APP_URL).origin);
}
