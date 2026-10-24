// One ESLint config for the whole monorepo. Besides style, it enforces the architecture:
// the dependency direction between packages (04-architecture §3), a pure `core`, and no console logging.
import { fileURLToPath } from 'node:url';
import js from '@eslint/js';
import nextVitals from 'eslint-config-next/core-web-vitals';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const NODE_IO_MODULES = [
  'fs',
  'fs/promises',
  'net',
  'http',
  'https',
  'child_process',
  'worker_threads',
  'async_hooks',
  'crypto',
  'os',
  'path',
  'dns',
  'tls',
  'cluster',
  'stream',
];
const IO_LIBRARIES = ['pg', 'pg-boss', 'drizzle-orm', 'pino', 'postgres', 'exceljs', 'pdf-lib', 'nodemailer'];

/** Packages each workspace package may import, in dependency order: core ← observability ← db ← ai ← integrations ← crew ← apps. */
const ALLOWED_INTERNAL = {
  core: [],
  observability: ['core'],
  db: ['core', 'observability'],
  ai: ['core', 'observability', 'db'],
  integrations: ['core', 'observability', 'db', 'ai'],
  crew: ['core', 'observability', 'db', 'ai', 'integrations'],
  ui: ['core'],
  fixtures: ['core'],
};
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

function internalRestriction(pkg) {
  const allowed = new Set([...ALLOWED_INTERNAL[pkg], 'config']);
  const forbidden = ALL_INTERNAL.filter((name) => name !== pkg && !allowed.has(name));
  return forbidden.map((name) => ({
    group: [`@marsa/${name}`, `@marsa/${name}/*`],
    message: `packages/${pkg} must not import @marsa/${name} (dependency direction, 04-architecture §3).`,
  }));
}

const packageRules = Object.keys(ALLOWED_INTERNAL).map((pkg) => {
  const patterns = internalRestriction(pkg);
  const paths = [];
  if (pkg === 'core') {
    for (const mod of NODE_IO_MODULES) {
      paths.push({ name: mod, message: 'packages/core is pure: no IO modules.' });
      paths.push({ name: `node:${mod}`, message: 'packages/core is pure: no IO modules.' });
    }
    for (const lib of IO_LIBRARIES) {
      patterns.push({ group: [lib, `${lib}/*`], message: 'packages/core is pure: no IO libraries.' });
    }
  }
  return {
    files: [`packages/${pkg}/**/*.{ts,tsx}`],
    rules: { 'no-restricted-imports': ['error', { paths, patterns }] },
  };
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
              group: ['@marsa/integrations/*/*'],
              message:
                'Apps get adapters from the integrations factory, never a concrete adapter (04-architecture §3).',
            },
          ],
        },
      ],
    },
  },
  {
    // Command-line scripts print to the terminal on purpose.
    files: ['scripts/**', '**/scripts/**', '**/*.config.{ts,mjs,js}'],
    rules: { 'no-console': 'off' },
  },
);
