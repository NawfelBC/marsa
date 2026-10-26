// Response headers (10-testing §6.4): a content security policy for every page, HSTS, and
// framing refused everywhere except the Outlook add-in, which Outlook on the web shows in a frame.
// Pure, so next.config.ts and the tests share it.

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

export function contentSecurityPolicy(options: { addin: boolean; dev: boolean }): string {
  const directives: Array<[string, string[]]> = [
    ['default-src', ["'self'"]],
    // Next.js inlines its bootstrap scripts; the policy still stops any script from another origin.
    [
      'script-src',
      [
        "'self'",
        "'unsafe-inline'",
        ...(options.dev ? ["'unsafe-eval'"] : []),
        ...(options.addin ? [OFFICE_JS] : []),
      ],
    ],
    ['style-src', ["'self'", "'unsafe-inline'"]],
    // The landing page's founder photo is a configurable https URL (SITE_FOUNDER_PHOTO_URL).
    ['img-src', ["'self'", 'data:', 'blob:', 'https:']],
    ['font-src', ["'self'", 'data:']],
    ['connect-src', ["'self'", ...(options.addin ? [OFFICE_JS] : [])]],
    ['frame-src', options.addin ? ["'self'", OFFICE_JS] : ["'none'"]],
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
 * The headers of a page: the add-in's pages may be framed by Office, nothing else may. Next.js fixes them
 * at build time, so they cannot depend on the URL an image is later served from: HSTS is always sent
 * (browsers ignore it over plain http, as on the local demo).
 */
export function securityHeaders(options: { addin: boolean; dev: boolean }): Header[] {
  return [
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    { key: 'Content-Security-Policy', value: contentSecurityPolicy(options) },
    ...(options.addin ? [] : [{ key: 'X-Frame-Options', value: 'DENY' }]),
    { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
  ];
}
