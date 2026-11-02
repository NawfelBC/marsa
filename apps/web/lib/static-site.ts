import { createHash } from 'node:crypto';
import { APP_PREFIXES } from './host-routing.ts';
import { contentSecurityPolicy, POSTHOG_INGEST_ORIGIN, securityHeaders } from './security-headers.ts';

// The marketing site as static files (scripts/export-site.ts, docs/DEPLOY.md): pages rendered once by the
// real server, so crawlers on usemarsa.com never wake the scaled-to-zero app. Pure helpers here; the
// script does the fetching and copying. Imports carry .ts: the script runs on Node without a build.

const TAG = /<([a-zA-Z][\w-]*)\b([^>]*)>/g;
const ATTRIBUTE = /([\w:-]+)\s*=\s*"([^"]*)"/g;
const INLINE_SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script>/g;

function attributes(raw: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const [, name, value] of raw.matchAll(ATTRIBUTE)) {
    if (name && value !== undefined) found.set(name.toLowerCase(), value.replaceAll('&amp;', '&'));
  }
  return found;
}

/** The path of a URL on this site (root-relative, or absolute on `siteOrigin`), or null for any other. */
export function sitePath(url: string, siteOrigin: string): string | null {
  if (url.startsWith('//')) return null;
  if (!url.startsWith('/') && !url.startsWith(`${siteOrigin}/`)) return null;
  return new URL(url, siteOrigin).pathname;
}

/** The contents of every inline script, in order (JSON data blocks too: hashing them costs nothing). */
export function inlineScripts(html: string): string[] {
  return [...html.matchAll(INLINE_SCRIPT)]
    .filter(([, attrs]) => !attributes(attrs ?? '').has('src'))
    .map(([, , body]) => body ?? '');
}

/** A CSP hash source for a script: the browser hashes the text between the tags as it is. */
export function scriptHash(script: string): string {
  return `sha256-${createHash('sha256').update(script, 'utf8').digest('base64')}`;
}

/** The files a page loads from its own site (scripts, styles, icons, images, preloads), without queries. */
export function assetPaths(html: string, siteOrigin: string): string[] {
  const urls: string[] = [];
  for (const [, tag, raw] of html.matchAll(TAG)) {
    const attrs = attributes(raw ?? '');
    const name = tag?.toLowerCase();
    if (name === 'a') continue;
    for (const key of ['src', 'poster']) {
      const value = attrs.get(key);
      if (value) urls.push(value);
    }
    for (const key of ['srcset', 'imagesrcset']) {
      for (const candidate of attrs.get(key)?.split(',') ?? []) {
        const url = candidate.trim().split(/\s+/)[0];
        if (url) urls.push(url);
      }
    }
    if (name === 'link' && !isNavigation(attrs)) urls.push(attrs.get('href') ?? '');
    // og:image and the like; og:url names a page, not a file.
    const meta = `${attrs.get('property') ?? ''} ${attrs.get('name') ?? ''}`.toLowerCase();
    if (name === 'meta' && meta.includes('image')) urls.push(attrs.get('content') ?? '');
  }
  return unique(urls.map((url) => sitePath(url, siteOrigin)));
}

/** Where a page's links lead on its own site (canonical and alternate links too; same-page anchors not). */
export function linkPaths(html: string, siteOrigin: string): string[] {
  const urls: string[] = [];
  for (const [, tag, raw] of html.matchAll(TAG)) {
    const attrs = attributes(raw ?? '');
    const name = tag?.toLowerCase();
    if (name !== 'a' && !(name === 'link' && isNavigation(attrs))) continue;
    const href = attrs.get('href');
    if (href && !href.startsWith('#')) urls.push(href);
  }
  return unique(urls.map((url) => sitePath(url, siteOrigin)));
}

/** The request's nonce means nothing in a file served to everyone; the hashes allow the scripts. */
export function withoutNonces(html: string): string {
  return html.replace(/\snonce="[^"]*"/g, '');
}

/** A page's file in the static site: / is index.html, /privacy is privacy.html. */
export function pageFile(path: string): string {
  return path === '/' ? 'index.html' : `${path.slice(1)}.html`;
}

export interface SiteConfigInput {
  pages: readonly string[];
  scriptHashes: readonly string[];
  appUrl: string;
  imageOrigin?: string | null;
}

/**
 * staticwebapp.config.json (Azure Static Web Apps): the same security headers as the app's marketing pages,
 * with the inline scripts allowed by hash; the pages without .html; Next's hashed files cached for good;
 * the app's paths sent to the app host. Redirects are 301: Static Web Apps refuses 307 and 308 in a rule.
 * Those to the app keep the prefix only (Static Web Apps cannot carry the rest of the path), which is
 * enough: the app's own links and emails already use its host.
 */
export function siteConfig(input: SiteConfigInput) {
  const app = new URL(input.appUrl).origin;
  const csp = contentSecurityPolicy({
    addin: false,
    dev: false,
    scriptHashes: input.scriptHashes,
    imageOrigin: input.imageOrigin,
    connectOrigin: POSTHOG_INGEST_ORIGIN,
  });
  const headers = Object.fromEntries([
    ['Content-Security-Policy', csp],
    ...securityHeaders({ addin: false }).map((h) => [h.key, h.value]),
  ]);
  return {
    trailingSlash: 'never',
    routes: [
      // trailingSlash 'never' sends /privacy/ here (Static Web Apps counts both as one route).
      ...input.pages
        .filter((path) => path !== '/')
        .map((path) => ({ route: path, rewrite: `/${pageFile(path)}` })),
      {
        route: '/_next/static/*',
        headers: { 'Cache-Control': 'public, max-age=31536000, immutable' },
      },
      // /api is reserved by Static Web Apps; nothing on the marketing host links there.
      ...APP_PREFIXES.filter((prefix) => prefix !== '/api').flatMap((prefix) => [
        { route: prefix, redirect: `${app}${prefix}`, statusCode: 301 },
        { route: `${prefix}/*`, redirect: `${app}${prefix}`, statusCode: 301 },
      ]),
    ],
    responseOverrides: { '404': { rewrite: '/404.html' } },
    globalHeaders: headers,
    // Static Web Apps sends .mp4 as octet-stream otherwise, which Safari refuses to play.
    mimeTypes: { '.webmanifest': 'application/manifest+json', '.mp4': 'video/mp4', '.webp': 'image/webp' },
  };
}

// <link> kinds that name a page rather than load a file.
const NAVIGATION_RELS = new Set([
  'canonical',
  'alternate',
  'next',
  'prev',
  'author',
  'help',
  'license',
  'search',
]);

function isNavigation(attrs: Map<string, string>): boolean {
  return (attrs.get('rel') ?? '')
    .toLowerCase()
    .split(/\s+/)
    .some((rel) => NAVIGATION_RELS.has(rel));
}

function unique(values: Array<string | null>): string[] {
  return [...new Set(values.filter((value): value is string => value !== null))];
}
