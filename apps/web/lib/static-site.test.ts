import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  assetPaths,
  inlineScripts,
  linkPaths,
  pageFile,
  scriptHash,
  siteConfig,
  sitePath,
  withoutNonces,
} from './static-site';

const SITE = 'https://usemarsa.com';

const PAGE = `<!DOCTYPE html><html><head>
<meta charset="utf-8"/><meta property="og:image" content="https://usemarsa.com/og.png"/>
<meta name="description" content="/not-a-file"/><meta property="og:url" content="https://usemarsa.com/privacy"/>
<link rel="canonical" href="https://usemarsa.com/terms"/>
<link rel="stylesheet" href="/_next/static/css/a.css" nonce="abc"/>
<link rel="icon" href="/icon.svg?icon.1a2b" type="image/svg+xml"/>
<link rel="preload" as="image" imageSrcSet="/site/a.webp 1x, /site/a@2x.webp 2x"/>
<script src="/_next/static/chunks/main.js" async="" nonce="abc"></script>
<script nonce="abc">(self.__next_f=self.__next_f||[]).push([0])</script>
<script type="application/ld+json" nonce="abc">{"@context":"https://schema.org"}</script>
</head><body>
<a href="#crew">Crew</a><a href="/privacy">Privacy</a><a href="https://usemarsa.com/terms#top">Terms</a>
<a href="https://app.usemarsa.com/login">Sign in</a><a href="mailto:contact@usemarsa.com">Mail</a>
<img src="https://cdn.example.com/me.jpg" alt=""/><video poster="/site/clip.webp" src="/site/clip.mp4"></video>
<a href="//evil.example/x">x</a>
</body></html>`;

describe('static marketing site', () => {
  it('finds the inline scripts, not the loaded ones, and hashes them as browsers do', () => {
    expect(inlineScripts(PAGE)).toEqual([
      '(self.__next_f=self.__next_f||[]).push([0])',
      '{"@context":"https://schema.org"}',
    ]);
    const expected = createHash('sha256').update('alert(1)').digest('base64');
    expect(scriptHash('alert(1)')).toBe(`sha256-${expected}`);
  });

  it("collects the page's own files: scripts, styles, icons, preloads, posters, og:image; not other sites", () => {
    expect(assetPaths(PAGE, SITE).sort()).toEqual(
      [
        '/_next/static/chunks/main.js',
        '/_next/static/css/a.css',
        '/icon.svg',
        '/og.png',
        '/site/a.webp',
        '/site/a@2x.webp',
        '/site/clip.mp4',
        '/site/clip.webp',
      ].sort(),
    );
  });

  it('collects links on its own site only, without anchors', () => {
    expect(linkPaths(PAGE, SITE).sort()).toEqual(['/privacy', '/terms']);
    expect(sitePath('//evil.example/x', SITE)).toBeNull();
    expect(sitePath('https://usemarsa.com.evil.example/x', SITE)).toBeNull();
  });

  it('drops the request nonce, which would be the same for every visitor', () => {
    expect(withoutNonces(PAGE)).not.toContain('nonce=');
    expect(inlineScripts(withoutNonces(PAGE))).toEqual(inlineScripts(PAGE));
  });

  it('names page files and writes the Static Web Apps config', () => {
    expect(pageFile('/')).toBe('index.html');
    expect(pageFile('/privacy')).toBe('privacy.html');
    const config = siteConfig({
      pages: ['/', '/privacy', '/terms'],
      scriptHashes: ['sha256-a=', 'sha256-b='],
      appUrl: 'https://app.usemarsa.com',
      imageOrigin: 'https://cdn.example.com',
    });
    expect(config.routes).toContainEqual({ route: '/privacy', rewrite: '/privacy.html' });
    // Static Web Apps refuses two rules for /privacy and /privacy/: trailingSlash handles the slash.
    expect(config.trailingSlash).toBe('never');
    expect(new Set(config.routes.map((r) => r.route.replace(/\/$/, ''))).size).toBe(config.routes.length);
    expect(config.routes).toContainEqual({
      route: '/login',
      redirect: 'https://app.usemarsa.com/login',
      statusCode: 301,
    });
    expect(config.routes).toContainEqual({
      route: '/app/*',
      redirect: 'https://app.usemarsa.com/app',
      statusCode: 301,
    });
    // Reserved by Static Web Apps.
    expect(config.routes.some((r) => r.route.startsWith('/api'))).toBe(false);
    expect(config.mimeTypes['.mp4']).toBe('video/mp4');
    expect(config.responseOverrides['404']).toEqual({ rewrite: '/404.html' });
    const csp = config.globalHeaders['Content-Security-Policy'];
    expect(csp).toContain("script-src 'self' 'sha256-a=' 'sha256-b=';");
    expect(csp).toContain("img-src 'self' data: blob: https://cdn.example.com");
    expect(csp).toContain("connect-src 'self' https://eu.i.posthog.com");
    expect(config.globalHeaders['X-Frame-Options']).toBe('DENY');
    expect(config.globalHeaders['Strict-Transport-Security']).toContain('max-age=31536000');
  });
});
