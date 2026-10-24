import { createHash } from 'node:crypto';

// Fields that must never appear in logs (07-observability §2.2). Listed at the top level and one level
// deep because pino's redaction matches exact paths.
const SENSITIVE_KEYS = [
  'password',
  'token',
  'accessToken',
  'refreshToken',
  'authorization',
  'apiKey',
  'credentials',
  'credentialsEncrypted',
  'secret',
  'cookie',
  'email',
  'phone',
  'whatsappPhone',
  'body',
  'bodyText',
  'bodyHtml',
  'attachments',
];

export const REDACT_PATHS = [
  ...SENSITIVE_KEYS,
  ...SENSITIVE_KEYS.map((key) => `*.${key}`),
  'req.headers.authorization',
  'req.headers.cookie',
];

/** `h:` + first 10 hex chars of sha256(lowercased address): correlatable but unreadable. */
export function hashIdentifier(value: string): string {
  return `h:${createHash('sha256').update(value.trim().toLowerCase()).digest('hex').slice(0, 10)}`;
}
