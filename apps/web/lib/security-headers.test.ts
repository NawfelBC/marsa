import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy, securityHeaders } from './security-headers';

const header = (list: ReturnType<typeof securityHeaders>, key: string) =>
  list.find((h) => h.key === key)?.value;

describe('security headers (10-testing §6.4)', () => {
  it('pages: no framing, scripts from the app only, HSTS', () => {
    const page = securityHeaders({ addin: false, dev: false });
    const csp = header(page, 'Content-Security-Policy')!;
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("script-src 'self' 'unsafe-inline'");
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).toContain("object-src 'none'");
    // Never forced to https: the local demo is served over http.
    expect(csp).not.toContain('upgrade-insecure-requests');
    expect(header(page, 'X-Frame-Options')).toBe('DENY');
    expect(header(page, 'Strict-Transport-Security')).toBe('max-age=31536000; includeSubDomains');
  });

  it('the add-in: framed by Office hosts only, with Office.js allowed', () => {
    const addin = securityHeaders({ addin: true, dev: false });
    const csp = header(addin, 'Content-Security-Policy')!;
    expect(csp).toMatch(
      /frame-ancestors 'self' https:\/\/outlook\.office\.com .*https:\/\/\*\.cloud\.microsoft/,
    );
    expect(csp).toContain('https://appsforoffice.microsoft.com');
    expect(header(addin, 'X-Frame-Options')).toBeUndefined();
  });

  it('development allows eval for hot reload, production never', () => {
    expect(contentSecurityPolicy({ addin: false, dev: true })).toContain("'unsafe-eval'");
    expect(contentSecurityPolicy({ addin: false, dev: false })).not.toContain("'unsafe-eval'");
  });
});
