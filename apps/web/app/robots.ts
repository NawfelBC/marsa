import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { containerAppHosts, hostKind } from '@/lib/host-routing';
import { env } from '@/lib/server';
import { robotsFor } from '@/lib/site-pages';

// Host-aware (B94): usemarsa.com is open to crawlers, app.usemarsa.com never is.
export default async function robots(): Promise<MetadataRoute.Robots> {
  const e = env();
  const kind = hostKind({
    host: (await headers()).get('host'),
    appUrl: e.APP_URL,
    marketingUrl: e.MARKETING_URL,
    extraAppHosts: containerAppHosts(process.env),
  });
  return robotsFor(kind, new URL(e.MARKETING_URL ?? e.APP_URL).origin);
}
