// One ESLint config for the whole monorepo. Besides style, it enforces the architecture:
// the dependency direction between packages (04-architecture §3), a pure `core`, and no console logging.
import { fileURLToPath } from 'node:url';
import js from '@eslint/js';
import nextVitals from 'eslint-config-next/core-web-vitals';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const ALL_INTERNAL = [
  'core',
  'observability',
  'db',
  'ai',
  'integrations',
  'crew',
  'ui',
  'fixtures',
  'config',
];

/** Packages each workspace package may import, in dependency order: core ← observability ← db ← ai ← integrations ← crew ← apps. */
const ALLOWED_INTERNAL = {
  core: [],
  observability: ['core'],
  db: ['core', 'observability', 'fixtures'],
  ai: ['core', 'observability', 'db'],
  integrations: ['core', 'observability', 'db', 'ai'],
  crew: ['core', 'observability', 'db', 'ai', 'integrations'],
  ui: ['core'],
  fixtures: ['core'],
};

/** External modules allowed at all in the two most constrained packages (allow-lists, not deny-lists). */
const EXTERNAL_ALLOW = {
  core: ['zod', 'vitest', 'fast-check'],
  ui: [
    'react',
    'react-dom',
    'lucide-react',
    'vitest',
    '@testing-library/react',
    '@testing-library/user-event',
  ],
};

// Escape for a unicode-mode RegExp (ESLint compiles patterns with the u flag, which rejects escaped - and /).
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// A relative path that climbs out of the current package into another workspace package.
const CROSS_PACKAGE_RELATIVE = {
  regex: `^(\\.\\./)+(packages/|apps/)?(${[...ALL_INTERNAL, 'web', 'worker'].join('|')})/(src|app|lib|styles|test)(/|$)`,
  message:
    'Import other workspace packages by name (@marsa/...), never by relative path (04-architecture §3).',
};

// D4: nothing is sent except through internalNotify (internal) or the approval executor (external). The
// mail library and the in-app notification store are reachable only from the modules that own them.
const SEND_GUARD = {
  nodemailer: {
    group: ['nodemailer', 'nodemailer/*'],
    message:
      'Only the SMTP mailer adapter imports nodemailer; system email goes through internalNotify (D4).',
  },
  notifyStore: {
    group: ['@marsa/db/notify-store'],
    message: 'In-app notifications are created only by internalNotify (D4).',
  },
};

function packageRestrictions(pkg, { allowNode = false, allowSend = [] } = {}) {
  const allowed = new Set([...ALLOWED_INTERNAL[pkg], 'config']);
  const patterns = ALL_INTERNAL.filter((name) => name !== pkg && !allowed.has(name)).map((name) => ({
    group: [`@marsa/${name}`, `@marsa/${name}/*`],
    message: `packages/${pkg} must not import @marsa/${name} (dependency direction, 04-architecture §3).`,
  }));
  patterns.push(CROSS_PACKAGE_RELATIVE);
  for (const [key, pattern] of Object.entries(SEND_GUARD))
    if (!allowSend.includes(key)) patterns.push(pattern);
  const externals = EXTERNAL_ALLOW[pkg];
  if (externals) {
    const ok = [...externals, ...ALLOWED_INTERNAL[pkg].map((n) => `@marsa/${n}`), `@marsa/${pkg}`];
    const alternatives = ok.map((m) => `${escape(m)}(/|$)`);
    if (allowNode) alternatives.push('node:');
    patterns.push({
      regex: `^(?!\\.|${alternatives.join('|')})`,
      message:
        pkg === 'core'
          ? 'packages/core is pure: only zod (and test tools) may be imported; no IO (10-testing §3.2).'
          : 'packages/ui imports only React, lucide-react and @marsa/core (04-architecture §3).',
    });
  }
  return ['error', { patterns }];
}

const RAW_DB = {
  group: ['@marsa/db/admin', '@marsa/db/testing'],
  message:
    'Raw database access is for migrations, the seed and tests; use tenant-scoped repositories (04 §6).',
};

function withRawDbGuard(pkg, options) {
  const [level, config] = packageRestrictions(pkg, options);
  return [level, { patterns: [...config.patterns, RAW_DB] }];
}

const packageRules = Object.keys(ALLOWED_INTERNAL).flatMap((pkg) => {
  const guarded = ['ai', 'integrations', 'crew'].includes(pkg);
  const rules = [
    {
      files: [`packages/${pkg}/**/*.{ts,tsx}`],
      rules: { 'no-restricted-imports': guarded ? withRawDbGuard(pkg) : packageRestrictions(pkg) },
    },
  ];
  if (pkg === 'integrations') {
    rules.push(
      {
        files: ['packages/integrations/src/mailer/smtp.ts'],
        rules: { 'no-restricted-imports': withRawDbGuard(pkg, { allowSend: ['nodemailer'] }) },
      },
      {
        files: ['packages/integrations/src/notify/internal-notify.ts'],
        rules: { 'no-restricted-imports': withRawDbGuard(pkg, { allowSend: ['notifyStore'] }) },
      },
    );
  }
  if (pkg === 'core') {
    rules.push({
      files: ['packages/core/**/*.ts'],
      rules: {
        'no-restricted-globals': [
          'error',
          ...['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'require'].map((name) => ({
            name,
            message: 'packages/core is pure: no network or module loading.',
          })),
        ],
        'no-restricted-syntax': [
          'error',
          { selector: 'ImportExpression', message: 'packages/core is pure: no dynamic imports.' },
        ],
      },
    });
  }
  if (pkg === 'ui') {
    // UI tests may read the kit files from disk.
    rules.push({
      files: ['packages/ui/**/*.test.{ts,tsx}'],
      rules: { 'no-restricted-imports': packageRestrictions('ui', { allowNode: true }) },
    });
  }
  return rules;
});

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/.next/**',
      '**/dist/**',
      '**/coverage/**',
      '**/.turbo/**',
      'design/**',
      'docs/**',
      '**/next-env.d.ts',
      '**/test-results/**',
      '**/playwright-report/**',
      'packages/db/migrations/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      'no-console': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  ...packageRules,
  // Next.js rules only for the web app.
  ...nextVitals.map((config) => ({ ...config, files: ['apps/web/**/*.{ts,tsx,js,jsx,mjs}'] })),
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    settings: { next: { rootDir: fileURLToPath(new URL('./apps/web', import.meta.url)) } },
    // Pages Router rule; the app uses the App Router.
    rules: { '@next/next/no-html-link-for-pages': 'off' },
  },
  {
    files: ['apps/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              // Concrete adapters are exported only under this subpath, for the factory and tests.
              group: ['@marsa/integrations/adapters', '@marsa/integrations/adapters/*'],
              message:
                'Apps get adapters from the integrations factory, never a concrete adapter (04-architecture §3).',
            },
            CROSS_PACKAGE_RELATIVE,
            RAW_DB,
            ...Object.values(SEND_GUARD),
          ],
        },
      ],
    },
  },
  {
    // Tests may use raw database access to arrange and inspect state.
    files: ['**/*.test.{ts,tsx}', '**/*.int.test.ts', '**/test/**', '**/e2e/**'],
    rules: { 'no-restricted-imports': 'off' },
  },
  {
    // `pnpm shadow-run:check` is a test harness: it creates its throwaway company and deletes it after.
    files: ['apps/worker/src/scripts/shadow-check.ts'],
    rules: { 'no-restricted-imports': 'off' },
  },
  {
    // `pnpm demo:inbox-check` and the coverage run (B280) are test harnesses on their own scratch database
    // (`marsa_inbox_*`, refused otherwise): they seed it and read what the worker did.
    files: ['apps/worker/src/scripts/inbox-run.ts'],
    rules: { 'no-restricted-imports': 'off' },
  },
  {
    // Command-line scripts print to the terminal on purpose.
    files: ['scripts/**', '**/scripts/**', '**/*.config.{ts,mjs,js}', '**/build.mjs'],
    rules: { 'no-console': 'off' },
  },
);
