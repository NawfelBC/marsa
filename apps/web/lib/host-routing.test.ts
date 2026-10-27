import { describe, expect, it } from 'vitest';
import { containerAppHosts, hostKind, routeByHost, type HostRoutingInput } from './host-routing';

const base = {
  appUrl: 'https://app.usemarsa.com',
  marketingUrl: 'https://usemarsa.com',
  search: '',
} satisfies Partial<HostRoutingInput>;

const route = (host: string | null, pathname: string, extra: Partial<HostRoutingInput> = {}) =>
  routeByHost({ ...base, host, pathname, ...extra });

describe('host-based routing', () => {
  it('without a marketing address, one host serves everything (development, tests, local demo)', () => {
    for (const path of ['/', '/app', '/login', '/api/webhooks/graph']) {
      expect(
        routeByHost({ ...base, marketingUrl: undefined, host: 'localhost:3000', pathname: path }),
      ).toEqual({ kind: 'serve' });
    }
  });

  it.each([
    ['/', { kind: 'serve' }],
    ['/og.png', { kind: 'serve' }],
    ['/icons/icon-192.png', { kind: 'serve' }],
    ['/manifest.webmanifest', { kind: 'serve' }],
    ['/application-form', { kind: 'serve' }],
    ['/login', { kind: 'redirect', location: 'https://app.usemarsa.com/login', status: 308 }],
    ['/app', { kind: 'redirect', location: 'https://app.usemarsa.com/app', status: 308 }],
    ['/app/approvals', { kind: 'redirect', location: 'https://app.usemarsa.com/app/approvals', status: 308 }],
    ['/ops', { kind: 'redirect', location: 'https://app.usemarsa.com/ops', status: 308 }],
    ['/addin/outlook', { kind: 'redirect', location: 'https://app.usemarsa.com/addin/outlook', status: 308 }],
    ['/invite/abc', { kind: 'redirect', location: 'https://app.usemarsa.com/invite/abc', status: 308 }],
    // Webhooks keep their method and body through a 308.
    [
      '/api/webhooks/graph',
      { kind: 'redirect', location: 'https://app.usemarsa.com/api/webhooks/graph', status: 308 },
    ],
  ])('the marketing host: %s', (path, decision) => {
    expect(route('usemarsa.com', path)).toEqual(decision);
  });

  it('keeps the query string when moving to the app host', () => {
    expect(route('usemarsa.com', '/login', { search: '?next=%2Fapp' })).toEqual({
      kind: 'redirect',
      location: 'https://app.usemarsa.com/login?next=%2Fapp',
      status: 308,
    });
  });

  it('www goes to the apex with the same path and query', () => {
    expect(route('www.usemarsa.com', '/', { search: '?utm=x' })).toEqual({
      kind: 'redirect',
      location: 'https://usemarsa.com/?utm=x',
      status: 308,
    });
    expect(route('WWW.usemarsa.com:443', '/app')).toEqual({
      kind: 'redirect',
      location: 'https://usemarsa.com/app',
      status: 308,
    });
  });

  it('the app host serves the app, and its root opens the app', () => {
    for (const path of [
      '/app',
      '/login',
      '/ops/demo',
      '/addin/outlook',
      '/api/webhooks/whatsapp',
      '/og.png',
    ]) {
      expect(route('app.usemarsa.com', path)).toEqual({ kind: 'serve' });
    }
    expect(route('app.usemarsa.com', '/')).toEqual({
      kind: 'redirect',
      location: 'https://app.usemarsa.com/app',
      status: 307,
    });
  });

  it('robots.txt, the sitemap and the icons answer on every host, never redirected (B94)', () => {
    for (const host of ['usemarsa.com', 'app.usemarsa.com', 'www.usemarsa.com', 'unknown.example']) {
      for (const path of ['/robots.txt', '/sitemap.xml', '/favicon.ico', '/manifest.webmanifest']) {
        expect(route(host, path)).toEqual({ kind: 'serve' });
      }
    }
  });

  it('the legal pages live on the marketing host', () => {
    expect(route('usemarsa.com', '/privacy')).toEqual({ kind: 'serve' });
    expect(route('usemarsa.com', '/terms')).toEqual({ kind: 'serve' });
    expect(route('app.usemarsa.com', '/privacy')).toEqual({
      kind: 'redirect',
      location: 'https://usemarsa.com/privacy',
      status: 308,
    });
    expect(route('app.usemarsa.com', '/terms', { search: '?x=1' })).toEqual({
      kind: 'redirect',
      location: 'https://usemarsa.com/terms?x=1',
      status: 308,
    });
    // Only those paths: a longer name is not a legal page.
    expect(route('app.usemarsa.com', '/privacy-settings')).toEqual({ kind: 'serve' });
  });

  it.each([
    ['app.usemarsa.com', 'app'],
    ['APP.usemarsa.com:443', 'app'],
    ['marsa-web.example.uaenorth.azurecontainerapps.io', 'app'],
    ['usemarsa.com', 'marketing'],
    ['www.usemarsa.com', 'marketing'],
    [null, 'marketing'],
  ] as const)('hostKind: %s is %s', (host, kind) => {
    expect(
      hostKind({ ...base, host, extraAppHosts: ['marsa-web.example.uaenorth.azurecontainerapps.io'] }),
    ).toBe(kind);
  });

  it('hostKind: without a marketing address there is one host', () => {
    expect(hostKind({ ...base, marketingUrl: undefined, host: 'usemarsa.com' })).toBe('single');
  });

  it('the Container App default address is the app too (before the domain is bound)', () => {
    const extraAppHosts = ['ca-marsa-demo-web.happy-sea-123.uaenorth.azurecontainerapps.io'];
    expect(
      route('ca-marsa-demo-web.happy-sea-123.uaenorth.azurecontainerapps.io', '/login', { extraAppHosts }),
    ).toEqual({ kind: 'serve' });
  });

  it('unknown hosts and a missing Host header get the marketing site', () => {
    expect(route('marsa.example.org', '/')).toEqual({ kind: 'serve' });
    expect(route('marsa.example.org', '/app')).toEqual({
      kind: 'redirect',
      location: 'https://app.usemarsa.com/app',
      status: 308,
    });
    expect(route(null, '/ops')).toMatchObject({ kind: 'redirect', status: 308 });
    // A trailing dot is the same host.
    expect(route('usemarsa.com.', '/')).toEqual({ kind: 'serve' });
  });

  it('health probes answer on any host, including a bare IP', () => {
    for (const host of ['10.40.0.12:3000', 'usemarsa.com', null]) {
      expect(route(host, '/api/health')).toEqual({ kind: 'serve' });
      expect(route(host, '/api/health/ready')).toEqual({ kind: 'serve' });
    }
  });

  it('reads the default address from the Container Apps variables', () => {
    expect(
      containerAppHosts({
        CONTAINER_APP_NAME: 'ca-marsa-demo-web',
        CONTAINER_APP_ENV_DNS_SUFFIX: 'x.uaenorth.azurecontainerapps.io',
      }),
    ).toEqual(['ca-marsa-demo-web.x.uaenorth.azurecontainerapps.io']);
    expect(containerAppHosts({ CONTAINER_APP_NAME: 'ca-marsa-demo-web' })).toEqual([]);
  });
});
