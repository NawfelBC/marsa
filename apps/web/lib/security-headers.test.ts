import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy, originOf, POSTHOG_INGEST_ORIGIN, securityHeaders } from './security-headers';

const header = (list: ReturnType<typeof securityHeaders>, key: string) =>
  list.find((h) => h.key === key)?.value;

describe('security headers (10-testing §6.4)', () => {
  it('pages: scripts only with the request nonce, nothing inline, no framing, no outside images', () => {
    const csp = contentSecurityPolicy({ addin: false, dev: false, nonce: 'abc123' });
    expect(csp).toContain("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("img-src 'self' data: blob:;");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain('upgrade-insecure-requests');
    // Pages frame only Marsa's own files (the document viewer).
    expect(csp).toContain("frame-src 'self';");
    const page = securityHeaders({ addin: false });
    expect(header(page, 'X-Frame-Options')).toBe('DENY');
    expect(header(securityHeaders({ addin: false, sameOriginFrames: true }), 'X-Frame-Options')).toBe(
      'SAMEORIGIN',
    );
    expect(header(page, 'Strict-Transport-Security')).toBe('max-age=31536000; includeSubDomains');
  });

  it('the founder photo origin is the one outside image', () => {
    const csp = contentSecurityPolicy({
      addin: false,
      dev: false,
      nonce: 'n',
      imageOrigin: originOf('https://cdn.example.com/me.jpg'),
    });
    expect(csp).toContain("img-src 'self' data: blob: https://cdn.example.com");
    expect(originOf('http://insecure.example/p.jpg')).toBeNull();
    expect(originOf('not a url')).toBeNull();
  });

  it('the add-in: framed by Office hosts only, with Office.js allowed', () => {
    const csp = contentSecurityPolicy({ addin: true, dev: false, nonce: 'n' });
    expect(csp).toMatch(
      /frame-ancestors 'self' https:\/\/outlook\.office\.com .*https:\/\/\*\.cloud\.microsoft/,
    );
    expect(csp).toContain('https://appsforoffice.microsoft.com');
    expect(header(securityHeaders({ addin: true }), 'X-Frame-Options')).toBeUndefined();
  });

  it('the static marketing site: inline scripts by hash, analytics to PostHog EU only', () => {
    const csp = contentSecurityPolicy({
      addin: false,
      dev: false,
      scriptHashes: ['sha256-abc=', 'sha256-def='],
      connectOrigin: POSTHOG_INGEST_ORIGIN,
    });
    expect(csp).toContain("script-src 'self' 'sha256-abc=' 'sha256-def=';");
    expect(csp).not.toContain('nonce-');
    expect(csp).not.toContain('strict-dynamic');
    expect(csp).toContain("connect-src 'self' https://eu.i.posthog.com;");
  });

  it('development allows eval for hot reload, production never', () => {
    expect(contentSecurityPolicy({ addin: false, dev: true, nonce: 'n' })).toContain("'unsafe-eval'");
  });
});
