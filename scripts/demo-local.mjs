#!/usr/bin/env node
// `pnpm demo:local` (09 §3.5): starts the offline demo stack with docker compose. The first run writes
// .demo-local.env with secrets made on this machine (never committed) and the demo password to sign in.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const envFile = join(root, '.demo-local.env');
if (!existsSync(envFile)) {
  const password = randomBytes(9).toString('base64url');
  writeFileSync(
    envFile,
    [
      '# Made by scripts/demo-local.mjs for the local offline demo only.',
      `AUTH_SECRET=${randomBytes(32).toString('base64url')}`,
      `ENCRYPTION_KEY=${randomBytes(32).toString('base64')}`,
      `DEMO_PASSWORD=${password}`,
      '',
    ].join('\n'),
    { mode: 0o600 },
  );
  process.stdout.write(`Wrote .demo-local.env. Demo users sign in with the password in that file.\n`);
}
const args = process.argv.slice(2);
execFileSync(
  'docker',
  ['compose', '-f', join(root, 'infra/docker/compose.demo.yml'), 'up', '--build', '-d', ...args],
  {
    stdio: 'inherit',
  },
);
process.stdout.write(
  'Marsa demo: http://localhost:3000 (operator console at /ops). Stop with: docker compose -f infra/docker/compose.demo.yml down\n',
);
