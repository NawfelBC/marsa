// Response headers (10-testing §6.4). The content security policy is strict and made per request in
// proxy.ts: scripts run only with that request's nonce (Next.js puts it on its own scripts), nothing
// inline otherwise, images from the app and one configured photo origin, no framing except the Outlook
// add-in by Office hosts. The fixed headers (HSTS, framing for older browsers, sniffing) are set in
// next.config.ts. Pure, so both and the tests share it.

/** Where Outlook shows the add-in (02 §2.15). */
export const OFFICE_FRAME_ANCESTORS = [
  'https://outlook.office.com',
  'https://outlook.office365.com',
  'https://outlook.live.com',
  'https://*.outlook.com',
  'https://*.office.com',
  'https://*.officeapps.live.com',
  'https://outlook.cloud.microsoft',
  'https://*.cloud.microsoft',
];

const OFFICE_JS = 'https://appsforoffice.microsoft.com';
/** Microsoft sign-in: the form posts there through a redirect (Chrome applies form-action to it). */
const MICROSOFT_LOGIN = 'https://login.microsoftonline.com';

/**
 * Where the marketing site's analytics go when it has its own host (B164): straight to PostHog EU, since
 * the static copy (scripts/export-site.ts) has no /ingest rewrite and must not wake the app for it.
 */
export const POSTHOG_INGEST_ORIGIN = 'https://eu.i.posthog.com';

export type CspOptions = {
  addin: boolean;
  dev: boolean;
  /** The landing page's founder photo (SITE_FOUNDER_PHOTO_URL), the one outside image allowed. */
  imageOrigin?: string | null;
  /** The one outside origin scripts may send to: the marketing site's analytics. */
  connectOrigin?: string | null;
} & (
  | { nonce: string }
  /** The static marketing site: no request, so no nonce; each inline script is allowed by its hash. */
  | { scriptHashes: readonly string[] }
);

export function contentSecurityPolicy(options: CspOptions): string {
  const directives: Array<[string, string[]]> = [
    ['default-src', ["'self'"]],
    // A nonce per request with strict-dynamic: only scripts Next.js (or a nonced script) loads run.
    // Office.js is listed for browsers without strict-dynamic. The static copy lists its inline scripts'
    // hashes instead, without strict-dynamic, so its own files under 'self' load as they are.
    [
      'script-src',
      [
        "'self'",
        ...('nonce' in options
          ? [`'nonce-${options.nonce}'`, "'strict-dynamic'"]
          : options.scriptHashes.map((hash) => `'${hash}'`)),
        ...(options.dev ? ["'unsafe-eval'"] : []),
        ...(options.addin ? [OFFICE_JS] : []),
      ],
    ],
    // React sets style attributes; the kit's inline styles are not scripts.
    ['style-src', ["'self'", "'unsafe-inline'"]],
    ['img-src', ["'self'", 'data:', 'blob:', ...(options.imageOrigin ? [options.imageOrigin] : [])]],
    ['font-src', ["'self'", 'data:']],
    [
      'connect-src',
      [
        "'self'",
        ...(options.addin ? [OFFICE_JS] : []),
        ...(options.connectOrigin ? [options.connectOrigin] : []),
      ],
    ],
    // Pages frame only Marsa's own files (the document viewer); the add-in also Office.js.
    ['frame-src', options.addin ? ["'self'", OFFICE_JS] : ["'self'"]],
    ['frame-ancestors', options.addin ? ["'self'", ...OFFICE_FRAME_ANCESTORS] : ["'none'"]],
    ['form-action', ["'self'", MICROSOFT_LOGIN]],
    ['base-uri', ["'self'"]],
    ['object-src', ["'none'"]],
    ['worker-src', ["'self'"]],
    ['manifest-src', ["'self'"]],
  ];
  return directives.map(([name, values]) => `${name} ${values.join(' ')}`).join('; ');
}

export interface Header {
  key: string;
  value: string;
}

/**
 * The fixed headers of a page. Next.js fixes them at build time, so they cannot depend on the URL an
 * image is later served from: HSTS is always sent (browsers ignore it over plain http, as on the local
 * demo). Only the add-in's pages may be framed (by Office), and stored files by Marsa's own pages.
 */
export function securityHeaders(options: { addin: boolean; sameOriginFrames?: boolean }): Header[] {
  return [
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    ...(options.addin
      ? []
      : [{ key: 'X-Frame-Options', value: options.sameOriginFrames ? 'SAMEORIGIN' : 'DENY' }]),
    { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
  ];
}

/** The origin of an https URL, or null. */
export function originOf(url: string | undefined | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' ? u.origin : null;
  } catch {
    return null;
  }
}
