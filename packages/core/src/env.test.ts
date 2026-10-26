import { describe, expect, it } from 'vitest';
import { EnvError, loadEnv, parseEnv } from './env';

const KEY_32_BYTES = Buffer.alloc(32, 7).toString('base64');

const minimal = {
  APP_ENV: 'development',
  DATABASE_URL: 'postgres://marsa:marsa@localhost:5432/marsa',
  APP_URL: 'http://localhost:3000',
  AUTH_SECRET: 'a'.repeat(32),
  ENCRYPTION_KEY: KEY_32_BYTES,
};

const gemini = {
  AI_PROVIDER: 'gemini',
  GEMINI_API_KEY: 'k',
  AI_MODEL_FAST: 'fast-model',
  AI_MODEL_SMART: 'smart-model',
  AI_MODEL_EMBED: 'embed-model',
};

function errorOf(source: Record<string, string | undefined>): EnvError {
  try {
    parseEnv(source);
  } catch (err) {
    if (err instanceof EnvError) return err;
    throw err;
  }
  throw new Error('expected parseEnv to throw');
}

describe('parseEnv', () => {
  it('accepts a minimal development environment and applies defaults', () => {
    const env = parseEnv(minimal);
    expect(env.APP_ENV).toBe('development');
    expect(env.AI_PROVIDER).toBe('fake');
    expect(env.AI_OFFLINE_MODE).toBe(false);
    expect(env.AI_FAKE_MODE).toBe('replay');
    expect(env.STORAGE_DRIVER).toBe('local');
    expect(env.EMBED_DIM).toBe(768);
    expect(env.AI_MAX_CONCURRENCY).toBe(4);
    expect(env.SMTP_PORT).toBe(1025);
    expect(env.LOG_LEVEL).toBe('info');
    expect(env.GEMINI_PAID_TIER_CONFIRMED).toBe(false);
    expect(env.DEMO_SEED).toBe(43);
    expect(env.WORKER_HEALTH_PORT).toBe(3001);
  });

  it.each([
    ['APP_ENV', undefined],
    ['DATABASE_URL', undefined],
    ['APP_URL', undefined],
    ['AUTH_SECRET', undefined],
    ['ENCRYPTION_KEY', undefined],
  ])('names the missing variable %s', (name, value) => {
    const err = errorOf({ ...minimal, [name]: value });
    expect(err.issues.map((i) => i.variable)).toContain(name);
    expect(err.message).toContain(name);
  });

  it.each([
    ['APP_ENV', 'staging'],
    ['DATABASE_URL', 'not a url'],
    ['AUTH_SECRET', 'too-short'],
    ['ENCRYPTION_KEY', Buffer.alloc(16).toString('base64')],
    ['ENCRYPTION_KEY', '%%%not-base64%%%'],
    ['AI_PROVIDER', 'openai'],
    ['AI_OFFLINE_MODE', 'yes'],
    ['EMBED_DIM', 'abc'],
    ['EMBED_DIM', '-5'],
    ['LOG_LEVEL', 'verbose'],
    ['AI_FAKE_MODE', 'live'],
    ['AI_PRICING_JSON', '{not json'],
  ])('rejects an invalid %s (%s)', (name, value) => {
    const err = errorOf({ ...minimal, [name]: value });
    expect(err.issues.map((i) => i.variable)).toContain(name);
  });

  it('treats empty strings as unset', () => {
    const env = parseEnv({ ...minimal, SENTRY_DSN: '', GEMINI_API_KEY: '' });
    expect(env.SENTRY_DSN).toBeUndefined();
    expect(env.GEMINI_API_KEY).toBeUndefined();
  });

  it('parses booleans and numbers from strings', () => {
    const env = parseEnv({
      ...minimal,
      AI_OFFLINE_MODE: 'true',
      GEMINI_PAID_TIER_CONFIRMED: 'true',
      EMBED_DIM: '1536',
    });
    expect(env.AI_OFFLINE_MODE).toBe(true);
    expect(env.GEMINI_PAID_TIER_CONFIRMED).toBe(true);
    expect(env.EMBED_DIM).toBe(1536);
  });

  it('requires the Gemini key and model ids when the provider is gemini', () => {
    const err = errorOf({ ...minimal, AI_PROVIDER: 'gemini' });
    expect(err.issues.map((i) => i.variable).sort()).toEqual(
      ['AI_MODEL_EMBED', 'AI_MODEL_FAST', 'AI_MODEL_SMART', 'GEMINI_API_KEY'].sort(),
    );
  });

  it('accepts the gemini provider when key and models are present', () => {
    const env = parseEnv({
      ...minimal,
      AI_PROVIDER: 'gemini',
      GEMINI_API_KEY: 'k',
      AI_MODEL_FAST: 'fast-model',
      AI_MODEL_SMART: 'smart-model',
      AI_MODEL_EMBED: 'embed-model',
    });
    expect(env.AI_PROVIDER).toBe('gemini');
  });

  it('requires the Azure connection string when the storage driver is azure', () => {
    const err = errorOf({ ...minimal, STORAGE_DRIVER: 'azure' });
    expect(err.issues.map((i) => i.variable)).toEqual(['AZURE_STORAGE_CONNECTION_STRING']);
  });

  it('requires mail settings in production and demo', () => {
    for (const appEnv of ['production', 'demo']) {
      const err = errorOf({ ...minimal, ...gemini, APP_ENV: appEnv, APP_URL: 'https://app.example.com' });
      expect(err.issues.map((i) => i.variable).sort()).toEqual(['MAIL_FROM', 'SMTP_HOST']);
    }
  });

  it('lets a demo on the fake mailer go without an SMTP host, but not without a sender', () => {
    const demo = {
      ...minimal,
      ...gemini,
      APP_ENV: 'demo',
      APP_URL: 'https://app.example.com',
      MAILER_DRIVER: 'fake',
    };
    expect(errorOf(demo).issues.map((i) => i.variable)).toEqual(['MAIL_FROM']);
    expect(parseEnv({ ...demo, MAIL_FROM: 'Marsa <no-reply@example.com>' }).MAILER_DRIVER).toBe('fake');
  });

  it('runs the worker in the web container only when asked, and reads the marketing address', () => {
    expect(parseEnv(minimal).RUN_WORKER_IN_WEB).toBe(false);
    const env = parseEnv({ ...minimal, RUN_WORKER_IN_WEB: 'true', MARKETING_URL: 'https://example.com' });
    expect(env.RUN_WORKER_IN_WEB).toBe(true);
    expect(env.MARKETING_URL).toBe('https://example.com');
  });

  it('accepts a pinned business clock outside production only', () => {
    expect(parseEnv({ ...minimal, APP_NOW: '2026-10-27T09:46:00+04:00' }).APP_NOW).toBe(
      '2026-10-27T09:46:00+04:00',
    );
    expect(errorOf({ ...minimal, APP_NOW: 'tomorrow' }).issues.map((i) => i.variable)).toEqual(['APP_NOW']);
    const prod = {
      ...minimal,
      APP_ENV: 'production',
      SMTP_HOST: 'smtp',
      MAIL_FROM: 'Marsa <a@b.c>',
      AI_OFFLINE_MODE: 'true',
      APP_NOW: '2026-10-27T09:46:00+04:00',
    };
    expect(errorOf(prod).issues.map((i) => i.variable)).toEqual(['APP_NOW']);
  });

  it('refuses the fake mailer in production', () => {
    const prod = {
      ...minimal,
      APP_ENV: 'production',
      SMTP_HOST: 'smtp',
      MAIL_FROM: 'Marsa <a@b.c>',
      AI_OFFLINE_MODE: 'true',
    };
    expect(errorOf({ ...prod, MAILER_DRIVER: 'fake' }).issues.map((i) => i.variable)).toEqual([
      'MAILER_DRIVER',
    ]);
    expect(parseEnv({ ...prod, APP_ENV: 'test', MAILER_DRIVER: 'fake' }).MAILER_DRIVER).toBe('fake');
  });

  it('refuses the fake AI provider in production unless offline mode is on', () => {
    const prod = { ...minimal, APP_ENV: 'production', SMTP_HOST: 'smtp', MAIL_FROM: 'Marsa <a@b.c>' };
    expect(errorOf(prod).issues.map((i) => i.variable)).toEqual(['AI_PROVIDER']);
    expect(errorOf({ ...prod, AI_PROVIDER: 'fake' }).issues.map((i) => i.variable)).toEqual(['AI_PROVIDER']);
    expect(parseEnv({ ...prod, AI_OFFLINE_MODE: 'true' }).AI_PROVIDER).toBe('fake');
    expect(parseEnv({ ...prod, ...gemini }).AI_PROVIDER).toBe('gemini');
    expect(parseEnv({ ...minimal, APP_ENV: 'demo', SMTP_HOST: 'smtp', MAIL_FROM: 'x' }).AI_PROVIDER).toBe(
      'fake',
    );
  });

  it.each([
    ['DATABASE_URL', 'http://example.com/db'],
    ['DATABASE_URL', 'foo:bar'],
    ['APP_URL', 'javascript:alert(1)'],
    ['SMTP_PORT', '99999'],
    ['SMTP_PORT', '0'],
    ['WORKER_HEALTH_PORT', '3001.5'],
    ['SENTRY_DSN', 'ftp://sentry.example.com'],
  ])('rejects %s=%s', (name, value) => {
    expect(errorOf({ ...minimal, [name]: value }).issues.map((i) => i.variable)).toContain(name);
  });

  it('accepts postgresql:// URLs and treats whitespace-only values as unset', () => {
    const env = parseEnv({ ...minimal, DATABASE_URL: 'postgresql://u:p@db:5432/marsa', DEMO_SEED: '   ' });
    expect(env.DEMO_SEED).toBe(43);
  });

  it('describes invalid values instead of calling them missing', () => {
    const err = errorOf({ ...minimal, AI_PRICING_JSON: '[1]', EMBED_DIM: 'abc' });
    for (const issue of err.issues) expect(issue.message).not.toBe('is required');
  });

  it('reports conditional problems even when the base schema fails', () => {
    const err = errorOf({ ...minimal, APP_ENV: undefined, AI_PROVIDER: 'gemini' });
    expect(err.issues.map((i) => i.variable).sort()).toEqual(
      ['AI_MODEL_EMBED', 'AI_MODEL_FAST', 'AI_MODEL_SMART', 'APP_ENV', 'GEMINI_API_KEY'].sort(),
    );
  });

  it('parses AI_PRICING_JSON into an object', () => {
    const env = parseEnv({
      ...minimal,
      AI_PRICING_JSON: '{"m":{"inputPerMTokUsd":1,"outputPerMTokUsd":2,"cachedInputPerMTokUsd":0.5}}',
    });
    expect(env.AI_PRICING_JSON).toEqual({
      m: { inputPerMTokUsd: 1, outputPerMTokUsd: 2, cachedInputPerMTokUsd: 0.5 },
    });
  });

  it('never echoes secret values in the error message', () => {
    const err = errorOf({ ...minimal, AUTH_SECRET: 'short-secret-value' });
    expect(err.message).not.toContain('short-secret-value');
  });
});

describe('loadEnv', () => {
  it('reads process.env once and caches the result', () => {
    const saved = { ...process.env };
    Object.assign(process.env, minimal);
    try {
      const first = loadEnv();
      process.env.APP_ENV = 'production';
      expect(loadEnv()).toBe(first);
      expect(first.APP_ENV).toBe('development');
    } finally {
      process.env = saved;
    }
  });
});
