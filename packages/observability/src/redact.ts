import { createHash } from 'node:crypto';

// Fields that must never appear in logs (07-observability §2.2). pino's redaction matches exact paths,
// so every key is listed in camelCase, snake_case and Capitalised forms, at the top level and up to
// three levels deep, plus the shapes HTTP-client errors use (err.config.headers, err.response.data).
const SENSITIVE_KEYS = [
  'password',
  'token',
  'accessToken',
  'refreshToken',
  'idToken',
  'authorization',
  'apiKey',
  'clientSecret',
  'credentials',
  'credentialsEncrypted',
  'secret',
  'cookie',
  'setCookie',
  'email',
  'phone',
  'whatsappPhone',
  'body',
  'bodyText',
  'bodyHtml',
  'attachments',
];

const snake = (key: string) => key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const kebab = (key: string) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const capital = (key: string) => key.charAt(0).toUpperCase() + key.slice(1);

function variants(key: string): string[] {
  return [...new Set([key, snake(key), capital(key), kebab(key)])];
}

/** pino path syntax: plain identifiers use dots, anything else needs bracket notation. */
const segment = (key: string) => (/^[A-Za-z_$][\w$]*$/.test(key) ? `.${key}` : `["${key}"]`);

export const REDACT_PATHS = SENSITIVE_KEYS.flatMap(variants).flatMap((key) => {
  const s = segment(key);
  const top = s.startsWith('.') ? s.slice(1) : s;
  return [top, `*${s}`, `*.*${s}`, `*.*.*${s}`];
});

/** `h:` + first 10 hex chars of sha256(lowercased address): correlatable but unreadable. */
export function hashIdentifier(value: string): string {
  return `h:${createHash('sha256').update(value.trim().toLowerCase()).digest('hex').slice(0, 10)}`;
}
