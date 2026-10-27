import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { containerAppHosts, hostKind } from '@/lib/host-routing';
import { env } from '@/lib/server';
import { robotsFor } from '@/lib/site-pages';

// Host-aware (B94): usemarsa.com is open to crawlers, app.usemarsa.com never is.
export const dynamic = 'force-dynamic';

export default async function robots(): Promise<MetadataRoute.Robots> {
  // The host first: it makes this a per-request route, never prerendered with the build's settings.
  const host = (await headers()).get('host');
  const e = env();
  const kind = hostKind({
    host,
    appUrl: e.APP_URL,
    marketingUrl: e.MARKETING_URL,
    extraAppHosts: containerAppHosts(process.env),
  });
  return robotsFor(kind, new URL(e.MARKETING_URL ?? e.APP_URL).origin);
}
