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

export interface CspOptions {
  addin: boolean;
  dev: boolean;
  nonce: string;
  /** The landing page's founder photo (SITE_FOUNDER_PHOTO_URL), the one outside image allowed. */
  imageOrigin?: string | null;
}

export function contentSecurityPolicy(options: CspOptions): string {
  const directives: Array<[string, string[]]> = [
    ['default-src', ["'self'"]],
    // A nonce per request with strict-dynamic: only scripts Next.js (or a nonced script) loads run.
    // Office.js is listed for browsers without strict-dynamic.
    [
      'script-src',
      [
        "'self'",
        `'nonce-${options.nonce}'`,
        "'strict-dynamic'",
        ...(options.dev ? ["'unsafe-eval'"] : []),
        ...(options.addin ? [OFFICE_JS] : []),
      ],
    ],
    // React sets style attributes; the kit's inline styles are not scripts.
    ['style-src', ["'self'", "'unsafe-inline'"]],
    ['img-src', ["'self'", 'data:', 'blob:', ...(options.imageOrigin ? [options.imageOrigin] : [])]],
    ['font-src', ["'self'", 'data:']],
    ['connect-src', ["'self'", ...(options.addin ? [OFFICE_JS] : [])]],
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
