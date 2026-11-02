import 'server-only';
import { POSTHOG_INGEST_ORIGIN } from './security-headers';
import { env } from './server';

// When the marketing site has its own host it is served as static files (scripts/export-site.ts), which
// hold no app and no /ingest rewrite: its links into the app and its analytics go to their own hosts.

/** A link from a marketing page into the app (the sign-in page). */
export function appHref(path: string): string {
  const e = env();
  return e.MARKETING_URL ? new URL(path, e.APP_URL).href : path;
}

/** Where the marketing pages send their analytics: PostHog EU itself, or our /ingest rewrite on one host. */
export function analyticsHost(): string {
  return env().MARKETING_URL ? POSTHOG_INGEST_ORIGIN : '/ingest';
}
