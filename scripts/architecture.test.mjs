// Guards the architecture rules in eslint.config.mjs: if a rule silently stops firing, this fails.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ESLint } from 'eslint';

const eslint = new ESLint();

async function messages(filePath, code) {
  const [result] = await eslint.lintText(code, { filePath });
  const fatal = result.messages.find((m) => m.fatal);
  if (fatal) throw new Error(`ESLint failed on ${filePath}: ${fatal.message}`);
  return result.messages;
}

/** [file, import specifier, should be forbidden] */
const IMPORTS = [
  // Dependency direction (04-architecture §3).
  ['packages/core/src/x.ts', '@marsa/db', true],
  ['packages/db/src/x.ts', '@marsa/ai', true],
  ['packages/db/src/x.ts', '@marsa/core/env', false],
  ['packages/ai/src/x.ts', '@marsa/crew', true],
  ['packages/ui/src/x.ts', '@marsa/observability', true],
  ['packages/ui/src/x.ts', '@marsa/core/crew', false],
  // Relative imports that climb into another package.
  ['packages/core/src/x.ts', '../../db/src/client', true],
  ['apps/web/app/x.ts', '../../../packages/integrations/src/email', true],
  ['packages/core/src/format/x.ts', '../crew', false],
  ['packages/core/src/format/x.ts', './number', false],
  // Apps never import a concrete adapter.
  ['apps/worker/src/x.ts', '@marsa/integrations/adapters/graph', true],
  ['apps/web/app/x.ts', '@marsa/integrations/adapters', true],
  ['apps/web/app/x.ts', '@marsa/integrations', false],
  // Raw database access stays in migrations, the seed and tests.
  ['apps/web/app/x.ts', '@marsa/db/admin', true],
  ['packages/crew/src/x.ts', '@marsa/db/admin', true],
  ['apps/web/app/x.ts', '@marsa/db', false],
  // D4: the mail library and the in-app notification store belong to internalNotify alone.
  ['apps/web/lib/x.ts', 'nodemailer', true],
  ['packages/crew/src/x.ts', 'nodemailer', true],
  ['packages/integrations/src/notify/x.ts', 'nodemailer', true],
  ['packages/integrations/src/mailer/smtp.ts', 'nodemailer', false],
  ['apps/web/app/x.ts', '@marsa/db/notify-store', true],
  ['packages/crew/src/x.ts', '@marsa/db/notify-store', true],
  ['packages/integrations/src/mailer/x.ts', '@marsa/db/notify-store', true],
  ['packages/integrations/src/notify/internal-notify.ts', '@marsa/db/notify-store', false],
  // core is an allow-list: zod and test tools only, no IO.
  ['packages/core/src/x.ts', 'node:fs', true],
  ['packages/core/src/x.ts', 'node:http2', true],
  ['packages/core/src/x.ts', 'node:sqlite', true],
  ['packages/core/src/x.ts', 'pg', true],
  ['packages/core/src/x.ts', 'axios', true],
  ['packages/core/src/x.ts', '@google/genai', true],
  ['packages/core/src/x.ts', 'zod', false],
  ['packages/core/src/x.test.ts', 'fast-check', false],
  // ui imports only React, lucide and core.
  ['packages/ui/src/x.tsx', 'pg', true],
  ['packages/ui/src/x.tsx', 'node:fs', true],
  ['packages/ui/src/x.test.ts', 'node:fs', false],
  ['packages/ui/src/x.tsx', 'lucide-react', false],
  ['packages/ui/src/x.tsx', 'react', false],
];

for (const [filePath, specifier, forbidden] of IMPORTS) {
  test(`${forbidden ? 'forbids' : 'allows'} '${specifier}' in ${filePath}`, async () => {
    const found = (await messages(filePath, `import x from '${specifier}';\nexport const a = x;\n`)).filter(
      (m) => m.ruleId === 'no-restricted-imports',
    );
    assert.equal(found.length > 0, forbidden, found.map((m) => m.message).join('\n'));
  });
}

test('forbids network globals and dynamic imports in core', async () => {
  const rules = (
    await messages(
      'packages/core/src/x.ts',
      "export const a = () => fetch('https://x');\nexport const b = () => import('pg');\n",
    )
  ).map((m) => m.ruleId);
  assert.ok(rules.includes('no-restricted-globals'));
  assert.ok(rules.includes('no-restricted-syntax'));
});

test('forbids console.log in app code', async () => {
  const rules = (await messages('apps/worker/src/x.ts', "console.log('x');\n")).map((m) => m.ruleId);
  assert.ok(rules.includes('no-console'));
});

// D4/D5: the system mailer never leaves @marsa/integrations: apps get only the notifier.
test('the integrations root exports no mailer', async () => {
  const { readFileSync } = await import('node:fs');
  const root = readFileSync('packages/integrations/src/index.ts', 'utf8');
  for (const name of ['createSystemMailer', 'SmtpMailer', 'FakeMailer', 'internalNotify,', 'SystemMailer']) {
    assert.ok(!root.includes(name), `packages/integrations/src/index.ts must not export ${name}`);
  }
});

// D4 / 02 §2.5 acceptance: external sends happen only in the approval executor. Apps cannot import the
// concrete adapters (B12), so the factory is the only way to an adapter: only the executor may call it.
test('only the approval executor obtains outbound adapters', async () => {
  const { readdirSync, readFileSync, statSync } = await import('node:fs');
  const { join } = await import('node:path');
  const allowed = new Set([
    'apps/worker/src/jobs/approval-execute.ts',
    'packages/integrations/src/outbound/factory.ts',
    'packages/integrations/src/accounting/factory.ts',
    'packages/integrations/src/index.ts',
  ]);
  const offenders = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name === '.next' || name === 'dist' || name.startsWith('.')) continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(ts|tsx|mjs)$/.test(name) && !/\.test\.(ts|tsx|mjs)$/.test(name) && !allowed.has(path)) {
        const text = readFileSync(path, 'utf8');
        // Posting to accounting leaves the building too (D4): the same single path.
        if (text.includes('createOutboundAdapters') || text.includes('createAccountingAdapter'))
          offenders.push(path);
      }
    }
  };
  walk('apps');
  walk('packages');
  assert.deepEqual(
    offenders,
    [],
    `createOutboundAdapters is used outside the executor: ${offenders.join(', ')}`,
  );
});

// D4 (review M4): no source outside @marsa/integrations reaches a concrete sender, so the factory (and
// with it the executor) stays the only path to one. Covers packages too, not only apps (ESLint covers
// apps), so a crew pipeline cannot construct an adapter and call .send itself.
test('no code outside integrations touches a concrete outbound adapter', async () => {
  const { readdirSync, readFileSync, statSync } = await import('node:fs');
  const { join } = await import('node:path');
  const forbidden = [
    '@marsa/integrations/adapters',
    'GraphEmailAdapter',
    'DemoEmailAdapter',
    'WhatsAppCloudAdapter',
    'WhatsAppSimulatorAdapter',
    'ZohoBooksAdapter',
    'ExportAccountingAdapter',
    'DemoAccountingAdapter',
    'ExportTmsAdapter',
    'MockTmsAdapter',
  ];
  const offenders = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name === '.next' || name === 'dist' || name.startsWith('.')) continue;
      const path = join(dir, name);
      if (path === join('packages', 'integrations')) continue;
      if (statSync(path).isDirectory()) {
        if (name === 'e2e' || name === 'test') continue;
        walk(path);
      } else if (/\.(ts|tsx|mjs)$/.test(name) && !/\.test\.(ts|tsx|mjs)$/.test(name)) {
        const text = readFileSync(path, 'utf8');
        for (const f of forbidden) if (text.includes(f)) offenders.push(`${path} (${f})`);
      }
    }
  };
  walk('apps');
  walk('packages');
  assert.deepEqual(offenders, [], `concrete adapters used outside integrations: ${offenders.join(', ')}`);
});
