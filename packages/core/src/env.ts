import { z } from 'zod';

// The single, validated view of process environment variables (04-architecture §10).
// Every app calls loadEnv() at startup and refuses to start when it throws.

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');
const int = (min: number) => z.coerce.number().int().min(min);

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

const pricingTable = z.record(
  z.string(),
  z.object({
    inputPerMTokUsd: z.number().nonnegative(),
    outputPerMTokUsd: z.number().nonnegative(),
    cachedInputPerMTokUsd: z.number().nonnegative().optional(),
  }),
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

const EnvSchema = z
  .object({
    APP_ENV: z.enum(APP_ENVS),
    DATABASE_URL: z.url(),
    APP_URL: z.url(),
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
    GEMINI_PAID_TIER_CONFIRMED: bool.default(false),
    GEMINI_INLINE_MAX_BYTES: int(1).default(15 * 1024 * 1024),
    AI_MAX_PDF_PAGES_PER_CALL: int(1).default(30),
    AI_MAX_CONCURRENCY: int(1).default(4),
    AI_EMBED_BATCH: int(1).default(100),
    EMBED_DIM: int(1).default(768),
    AI_PRICING_JSON: jsonString.pipe(pricingTable).optional(),
    AI_CALLS_RETENTION_DAYS: int(1).default(90),
    MEMORY_EXAMPLE_MAX_CHARS: int(1).default(2000),

    MS_CLIENT_ID: z.string().optional(),
    MS_CLIENT_SECRET: z.string().optional(),
    MS_TENANT: z.string().optional(),

    META_APP_SECRET: z.string().optional(),
    META_VERIFY_TOKEN: z.string().optional(),
    META_WHATSAPP_TOKEN: z.string().optional(),

    ZOHO_CLIENT_ID: z.string().optional(),
    ZOHO_CLIENT_SECRET: z.string().optional(),
    ZOHO_REFRESH_TOKEN: z.string().optional(),
    ZOHO_ORGANIZATION_ID: z.string().optional(),
    ZOHO_API_DOMAIN: z.url().optional(),

    SMTP_HOST: z.string().optional(),
    SMTP_PORT: int(1).default(1025),
    SMTP_USER: z.string().optional(),
    SMTP_PASSWORD: z.string().optional(),
    MAIL_FROM: z.string().optional(),

    OPERATOR_ALERT_EMAIL: z.email().optional(),
    OPERATOR_ALERT_WHATSAPP: z.string().optional(),

    DEMO_PASSWORD: z.string().min(8, 'must be at least 8 characters').optional(),
    DEMO_SEED: int(0).default(43),

    SENTRY_DSN: z.url().optional(),
    LANGFUSE_PUBLIC_KEY: z.string().optional(),
    LANGFUSE_SECRET_KEY: z.string().optional(),
    LANGFUSE_HOST: z.url().optional(),

    LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
    WORKER_HEALTH_PORT: int(1).default(3001),
  })
  .superRefine((env, ctx) => {
    const requireVar = (name: keyof typeof env, reason: string) => {
      if (env[name] === undefined) {
        ctx.addIssue({ code: 'custom', path: [name], message: `is required ${reason}` });
      }
    };
    if (env.AI_PROVIDER === 'gemini') {
      for (const name of ['GEMINI_API_KEY', 'AI_MODEL_FAST', 'AI_MODEL_SMART', 'AI_MODEL_EMBED'] as const) {
        requireVar(name, 'when AI_PROVIDER=gemini');
      }
    }
    if (env.STORAGE_DRIVER === 'azure') {
      requireVar('AZURE_STORAGE_CONNECTION_STRING', 'when STORAGE_DRIVER=azure');
    }
    if (env.APP_ENV === 'production' || env.APP_ENV === 'demo') {
      requireVar('SMTP_HOST', `when APP_ENV=${env.APP_ENV}`);
      requireVar('MAIL_FROM', `when APP_ENV=${env.APP_ENV}`);
    }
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

/** Validates an environment source. Empty strings count as unset. Throws EnvError listing every bad variable. */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const cleaned: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined && value !== '') cleaned[key] = value;
  }
  const result = EnvSchema.safeParse(cleaned);
  if (result.success) return result.data;
  throw new EnvError(
    result.error.issues.map((issue) => ({
      variable: String(issue.path[0] ?? '(root)'),
      // Zod messages never include the received value for these checks, so secrets are not echoed.
      message: issue.code === 'invalid_type' && issue.input === undefined ? 'is required' : issue.message,
    })),
  );
}

let cached: Env | undefined;

/** Reads and validates process.env once per process. */
export function loadEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}
