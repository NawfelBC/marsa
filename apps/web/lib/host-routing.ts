// Host-based routing (docs/DEPLOY.md): the marketing site on MARKETING_URL's host, `www.` sending to it,
// and the app (sign-in, /app, /ops, the add-in, webhooks) on APP_URL's host. Any other host is treated as
// the marketing site. Without MARKETING_URL (development, tests, the local demo) one host serves both.

export type HostDecision = { kind: 'serve' } | { kind: 'redirect'; location: string; status: 307 | 308 };

export interface HostRoutingInput {
  /** The request's Host header (may carry a port). */
  host: string | null;
  pathname: string;
  search: string;
  appUrl: string;
  marketingUrl?: string;
  /** Other names of the app host, e.g. the Container App's default address before the domain is bound. */
  extraAppHosts?: readonly string[];
}

// Paths that belong to the app. On the marketing host they move to the app host, same path and query.
export const APP_PREFIXES = ['/app', '/ops', '/login', '/invite', '/addin', '/api', '/demo', '/dev'];

// Pages of the marketing site only. On the app host they move to the marketing host.
const MARKETING_PATHS = ['/privacy', '/terms'];

// Answered by every host for itself (robots.ts and sitemap.ts read the host), never redirected.
const METADATA_PATHS = new Set(['/robots.txt', '/sitemap.xml', '/favicon.ico', '/manifest.webmanifest']);

const SERVE: HostDecision = { kind: 'serve' };

/** Which site a host is: the app (never indexed), the marketing site, or one host for both. */
export type HostKind = 'app' | 'marketing' | 'single';

function hostname(host: string | null): string {
  return (host ?? '').trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
}

function isUnder(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function hostKind(
  input: Pick<HostRoutingInput, 'host' | 'appUrl' | 'marketingUrl' | 'extraAppHosts'>,
): HostKind {
  if (!input.marketingUrl) return 'single';
  const appHosts = new Set([new URL(input.appUrl).hostname, ...(input.extraAppHosts ?? []).map(hostname)]);
  return appHosts.has(hostname(input.host)) ? 'app' : 'marketing';
}

export function routeByHost(input: HostRoutingInput): HostDecision {
  if (!input.marketingUrl) return SERVE;
  // Health probes reach the container by IP, with no public host name.
  if (isUnder(input.pathname, '/api/health')) return SERVE;
  if (METADATA_PATHS.has(input.pathname)) return SERVE;

  const app = new URL(input.appUrl);
  const marketing = new URL(input.marketingUrl);
  const host = hostname(input.host);

  if (hostKind(input) === 'app') {
    // The app's front door is the app itself (the sign-in page when signed out).
    if (input.pathname === '/') return { kind: 'redirect', location: new URL('/app', app).href, status: 307 };
    if (MARKETING_PATHS.some((path) => isUnder(input.pathname, path)))
      return {
        kind: 'redirect',
        location: `${marketing.origin}${input.pathname}${input.search}`,
        status: 308,
      };
    return SERVE;
  }
  if (host === `www.${marketing.hostname}`) {
    return {
      kind: 'redirect',
      location: `${marketing.origin}${input.pathname}${input.search}`,
      status: 308,
    };
  }
  // The marketing host, and any unknown host: the marketing pages here, the app on its own host.
  if (APP_PREFIXES.some((prefix) => isUnder(input.pathname, prefix))) {
    return { kind: 'redirect', location: `${app.origin}${input.pathname}${input.search}`, status: 308 };
  }
  return SERVE;
}

/**
 * The Container App's default address (`<app>.<environment suffix>`), from the variables Azure Container
 * Apps sets in every container, so the app answers there before the custom domain is bound.
 */
export function containerAppHosts(env: Record<string, string | undefined>): string[] {
  const name = env.CONTAINER_APP_NAME;
  const suffix = env.CONTAINER_APP_ENV_DNS_SUFFIX;
  return name && suffix ? [`${name}.${suffix}`] : [];
}
