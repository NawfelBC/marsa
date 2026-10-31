import { z } from 'zod';

// The single, validated view of process environment variables (04-architecture §10).
// Every app calls loadEnv() at startup and refuses to start when it throws.

const bool = z
  .enum(['true', 'false'], { message: 'must be "true" or "false"' })
  .transform((v) => v === 'true');
const int = (min: number, max = Number.MAX_SAFE_INTEGER) =>
  z
    .string()
    .regex(/^-?\d+$/, 'must be a whole number')
    .transform(Number)
    .pipe(z.number().int().min(min).max(max));
const port = int(1, 65535);

const base64Key32 = z.string().refine(
  (value) => {
    try {
      return /^[A-Za-z0-9+/]+={0,2}$/.test(value) && atob(value).length === 32;
    } catch {
      return false;
    }
  },
  { message: 'must be 32 random bytes, base64-encoded (e.g. `openssl rand -base64 32`)' },
);

const postgresUrl = z.url({
  protocol: /^postgres(ql)?$/,
  message: 'must be a postgres:// or postgresql:// URL',
});
const httpUrl = z.url({ protocol: /^https?$/, message: 'must be an http:// or https:// URL' });

const pricingTable = z.record(
  z.string(),
  z.object({
    inputPerMTokUsd: z.number().nonnegative(),
    outputPerMTokUsd: z.number().nonnegative(),
    cachedInputPerMTokUsd: z.number().nonnegative().optional(),
  }),
  { message: 'must be an object keyed by model id' },
);

const jsonString = z.string().transform((value, ctx) => {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    ctx.addIssue({ code: 'custom', message: 'must be valid JSON' });
    return z.NEVER;
  }
});

export const APP_ENVS = ['development', 'test', 'demo', 'production'] as const;
export type AppEnv = (typeof APP_ENVS)[number];

const EnvSchema = z.object({
  APP_ENV: z.enum(APP_ENVS, { message: `must be one of ${APP_ENVS.join(', ')}` }),
  DATABASE_URL: postgresUrl,
  APP_URL: httpUrl,
  /**
   * The marketing site's address (e.g. https://usemarsa.com). Set: the proxy routes by host (the
   * marketing site on this host and www, the app on APP_URL's host). Unset: one host serves both.
   */
  MARKETING_URL: httpUrl.optional(),
  AUTH_SECRET: z.string().min(32, 'must be at least 32 characters'),
  ENCRYPTION_KEY: base64Key32,

  STORAGE_DRIVER: z.enum(['local', 'azure']).default('local'),
  STORAGE_LOCAL_PATH: z.string().default('./storage'),
  AZURE_STORAGE_CONNECTION_STRING: z.string().optional(),

  AI_PROVIDER: z.enum(['gemini', 'fake']).default('fake'),
  GEMINI_API_KEY: z.string().optional(),
  AI_MODEL_FAST: z.string().optional(),
  AI_MODEL_SMART: z.string().optional(),
  AI_MODEL_EMBED: z.string().optional(),
  AI_OFFLINE_MODE: bool.default(false),
  AI_FAKE_MODE: z.enum(['replay', 'record', 'generic']).default('replay'),
  /** Simulated latency of recorded answers (06 §4: default 300 ms; the demo uses 2–6 s). */
  AI_FAKE_LATENCY_MS: int(0).default(300),
  /** Record mode records only prompts without a recording (a new demo scenario): the rest replay. */
  AI_RECORD_ONLY_MISSING: bool.default(false),
  /** Offline demo pacing (09 §3.5): replayed answers come after this share of the recorded latency… */
  AI_OFFLINE_LATENCY_FACTOR: z.coerce.number().min(0).max(5).default(0.6),
  /** …and never sooner than this. */
  AI_OFFLINE_MIN_LATENCY_MS: int(0).default(1500),
  /** Debugging offline misses: the hashed input of every call with no recording is written here. */
  AI_FIXTURE_MISS_DIR: z.string().optional(),
  GEMINI_PAID_TIER_CONFIRMED: bool.default(false),
  GEMINI_INLINE_MAX_BYTES: int(1).default(15 * 1024 * 1024),
  AI_MAX_PDF_PAGES_PER_CALL: int(1).default(30),
  AI_MAX_CONCURRENCY: int(1).default(4),
  AI_EMBED_BATCH: int(1).default(100),
  EMBED_DIM: int(1).default(768),
  AI_PRICING_JSON: jsonString.pipe(pricingTable).optional(),
  AI_CALLS_RETENTION_DAYS: int(1).default(90),
  /** Partial override of DEFAULT_OPS_THRESHOLDS (07 §5), e.g. {"overview":{"needsReview":{"amber":5}}}. */
  OPS_THRESHOLDS_JSON: jsonString.pipe(z.record(z.string(), z.unknown())).optional(),
  MEMORY_EXAMPLE_MAX_CHARS: int(1).default(2000),

  MS_CLIENT_ID: z.string().optional(),
  MS_CLIENT_SECRET: z.string().optional(),
  // A directory id: multi-tenant values (common, organizations) would accept any directory's email claims.
  MS_TENANT: z.uuid('must be the directory (tenant) id, not common or organizations').optional(),

  // Gmail inbox sync behind configuration (M5): an OAuth client whose refresh tokens are stored per connection.
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),

  // Email forwarding intake for pilots (B102): the one shared mailbox every client alias delivers to.
  // Unset: forwarding.sync does nothing.
  FORWARDING_IMAP_HOST: z.string().optional(),
  FORWARDING_IMAP_PORT: port.default(993),
  FORWARDING_IMAP_USER: z.string().optional(),
  FORWARDING_IMAP_PASSWORD: z.string().optional(),
  /** The receiving server's id in Authentication-Results (B102); unset: Spacemail's, seen on a real delivery. */
  FORWARDING_AUTHSERV_ID: z.string().optional(),

  META_APP_SECRET: z.string().optional(),
  META_VERIFY_TOKEN: z.string().optional(),
  META_WHATSAPP_TOKEN: z.string().optional(),

  ZOHO_CLIENT_ID: z.string().optional(),
  ZOHO_CLIENT_SECRET: z.string().optional(),
  ZOHO_REFRESH_TOKEN: z.string().optional(),
  ZOHO_ORGANIZATION_ID: z.string().optional(),
  ZOHO_API_DOMAIN: httpUrl.optional(),

  MAILER_DRIVER: z.enum(['smtp', 'fake']).default('smtp'),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: port.default(1025),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  MAIL_FROM: z.string().optional(),
  /** Development only: demo-tenant emails are also delivered to the local SMTP catcher (Mailpit). */
  EMAIL_DEMO_FORWARD: bool.default(false),

  OPERATOR_ALERT_EMAIL: z.email().optional(),
  /** The landing page's contacts (02 §2.18): "Book a visit on WhatsApp", the email and the founder photo. */
  SITE_WHATSAPP_NUMBER: z
    .string()
    .regex(/^\+\d{8,15}$/, 'must be an international number like +971501234567')
    .optional(),
  SITE_CONTACT_EMAIL: z.email().default('contact@usemarsa.com'),
  SITE_FOUNDER_PHOTO_URL: httpUrl.optional(),
  /** PostHog project key (public, `phc_…`) for the marketing pages' visitor analytics. Unset: none. */
  POSTHOG_KEY: z
    .string()
    .regex(/^phc_\w+$/, 'must be a PostHog project key like phc_…')
    .optional(),
  OPERATOR_ALERT_WHATSAPP: z.string().optional(),

  DEMO_PASSWORD: z.string().min(8, 'must be at least 8 characters').optional(),
  /** The demo operator's sign-in address on a deployed demo (B191); unset keeps nawfel@marsa.local. */
  DEMO_OPERATOR_EMAIL: z.email().optional(),
  DEMO_SEED: int(0).default(43),
  /**
   * The private demo link's key (`/login?demo=<key>`): without it the one-click demo sign-in is neither
   * shown nor accepted. Unset disables it; production never offers it.
   */
  DEMO_LOGIN_KEY: z.string().min(16, 'must be at least 16 characters').optional(),
  /** Live AI calls a demo tenant may make per UTC day; past it, the crew waits until tomorrow. */
  DEMO_DAILY_AI_CALL_LIMIT: int(0).default(200),

  SENTRY_DSN: httpUrl.optional(),
  LANGFUSE_PUBLIC_KEY: z.string().optional(),
  LANGFUSE_SECRET_KEY: z.string().optional(),
  LANGFUSE_HOST: httpUrl.optional(),

  /**
   * Pins the business clock ("now" for screens and metrics) to an instant, for E2E and demo
   * walkthroughs at the canonical anchor. Sign-in and sessions keep real time. Never in production.
   */
  APP_NOW: z.iso.datetime({ offset: true, message: 'must be an ISO instant with an offset' }).optional(),

  /** Proxies in front of the app that append to X-Forwarded-For (the client IP is read from the right). */
  TRUSTED_PROXY_HOPS: int(1).default(1),

  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
  WORKER_HEALTH_PORT: port.default(3001),
  /** false: no scheduled runs (the scenario check, where an hourly scan mid-run would change AI inputs). */
  WORKER_SCHEDULES: bool.default(true),
  /**
   * The web server also runs the worker in a child process (the demo's single container, without a
   * worker app). Jobs and schedules then run only while the web container is awake.
   */
  RUN_WORKER_IN_WEB: bool.default(false),

  // Injected at build time; optional everywhere.
  MARSA_VERSION: z.string().default('0.0.0'),
  MARSA_COMMIT: z.string().default('unknown'),
});

export type Env = z.infer<typeof EnvSchema>;

export interface EnvIssue {
  variable: string;
  message: string;
}

export class EnvError extends Error {
  constructor(public readonly issues: EnvIssue[]) {
    super(
      `Invalid environment configuration:\n${issues.map((i) => `  - ${i.variable}: ${i.message}`).join('\n')}`,
    );
    this.name = 'EnvError';
  }
}

/**
 * Requirements that depend on other variables. They run on the raw input, independently of the base
 * schema, so every problem is reported in one run (an invalid APP_ENV does not hide a missing key).
 */
function conditionalIssues(raw: Record<string, string>): EnvIssue[] {
  const issues: EnvIssue[] = [];
  const require = (name: string, reason: string) => {
    if (raw[name] === undefined) issues.push({ variable: name, message: `is required ${reason}` });
  };
  if (raw.AI_PROVIDER === 'gemini') {
    for (const name of ['GEMINI_API_KEY', 'AI_MODEL_FAST', 'AI_MODEL_SMART', 'AI_MODEL_EMBED']) {
      require(name, 'when AI_PROVIDER=gemini');
    }
  }
  if (raw.STORAGE_DRIVER === 'azure') require('AZURE_STORAGE_CONNECTION_STRING', 'when STORAGE_DRIVER=azure');
  if (raw.APP_ENV === 'production' || raw.APP_ENV === 'demo') {
    // A demo may run on the fake mailer (nothing leaves); it still needs a sender for the outbox.
    if (raw.MAILER_DRIVER !== 'fake') require('SMTP_HOST', `when APP_ENV=${raw.APP_ENV}`);
    require('MAIL_FROM', `when APP_ENV=${raw.APP_ENV}`);
  }
  if (raw.APP_ENV === 'production' && raw.APP_NOW !== undefined) {
    issues.push({ variable: 'APP_NOW', message: 'must not be set in production (the clock is real there)' });
  }
  if (raw.APP_ENV === 'production' && raw.MAILER_DRIVER === 'fake') {
    issues.push({
      variable: 'MAILER_DRIVER',
      message: 'must be smtp in production (the fake mailer drops every email)',
    });
  }
  // Real client data must never be answered by the stub provider; offline replay is the only exception.
  if (
    raw.APP_ENV === 'production' &&
    (raw.AI_PROVIDER ?? 'fake') === 'fake' &&
    raw.AI_OFFLINE_MODE !== 'true'
  ) {
    issues.push({
      variable: 'AI_PROVIDER',
      message:
        'must be a real provider in production (the fake provider is only for tests and offline demos)',
    });
  }
  return issues;
}

/** Validates an environment source. Empty strings count as unset. Throws EnvError listing every bad variable. */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const cleaned: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined && value.trim() !== '') cleaned[key] = value;
  }
  const result = EnvSchema.safeParse(cleaned);
  const issues: EnvIssue[] = result.success
    ? []
    : result.error.issues.map((issue) => {
        const variable = String(issue.path[0] ?? '(root)');
        // Messages describe the rule, never the received value, so secrets are not echoed.
        return { variable, message: cleaned[variable] === undefined ? 'is required' : issue.message };
      });
  const seen = new Set(issues.map((i) => `${i.variable}:${i.message}`));
  for (const issue of conditionalIssues(cleaned)) {
    if (!seen.has(`${issue.variable}:${issue.message}`)) issues.push(issue);
  }
  if (issues.length > 0 || !result.success) throw new EnvError(issues);
  return result.data;
}

let cached: Env | undefined;

/** Reads and validates process.env once per process. */
export function loadEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}
