// Guards the architecture rules in eslint.config.mjs: if a rule silently stops firing, this fails.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ESLint } from 'eslint';

const eslint = new ESLint();

async function restrictedImportErrors(filePath, code) {
  const [result] = await eslint.lintText(code, { filePath });
  return result.messages.filter((m) => m.ruleId === 'no-restricted-imports').map((m) => m.message);
}

const cases = [
  ['packages/core/src/x.ts', "import { createDb } from '@marsa/db';\nexport const a = createDb;\n", true],
  [
    'packages/core/src/x.ts',
    "import { readFileSync } from 'node:fs';\nexport const a = readFileSync;\n",
    true,
  ],
  ['packages/core/src/x.ts', "import pg from 'pg';\nexport const a = pg;\n", true],
  ['packages/core/src/x.ts', "import { z } from 'zod';\nexport const a = z;\n", false],
  ['packages/db/src/x.ts', "import { callAi } from '@marsa/ai';\nexport const a = callAi;\n", true],
  ['packages/db/src/x.ts', "import { loadEnv } from '@marsa/core/env';\nexport const a = loadEnv;\n", false],
  [
    'packages/ui/src/x.ts',
    "import { createLogger } from '@marsa/observability';\nexport const a = createLogger;\n",
    true,
  ],
  ['packages/ui/src/x.ts', "import { CREW } from '@marsa/core/crew';\nexport const a = CREW;\n", false],
  ['packages/ai/src/x.ts', "import { x } from '@marsa/crew';\nexport const a = x;\n", true],
  [
    'apps/worker/src/x.ts',
    "import { x } from '@marsa/integrations/email/graph';\nexport const a = x;\n",
    true,
  ],
];

for (const [filePath, code, shouldFail] of cases) {
  test(`${shouldFail ? 'forbids' : 'allows'} ${code.split('\n')[0]} in ${filePath}`, async () => {
    const errors = await restrictedImportErrors(filePath, code);
    assert.equal(errors.length > 0, shouldFail, errors.join('\n'));
  });
}

test('forbids console.log in app code', async () => {
  const [result] = await eslint.lintText("console.log('x');\n", { filePath: 'apps/worker/src/x.ts' });
  assert.ok(result.messages.some((m) => m.ruleId === 'no-console'));
});
