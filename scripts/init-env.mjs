// Adds every variable from .env.example that is missing in .env, generating secrets.
// Never changes or removes an existing line (B9).
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, appendFileSync } from 'node:fs';

const GENERATED = {
  AUTH_SECRET: () => randomBytes(32).toString('base64url'),
  ENCRYPTION_KEY: () => randomBytes(32).toString('base64'),
  DEMO_PASSWORD: () => randomBytes(12).toString('base64url'),
};

const parse = (text) =>
  new Map(
    text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#') && line.includes('='))
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  );

const example = parse(readFileSync('.env.example', 'utf8'));
const currentText = existsSync('.env') ? readFileSync('.env', 'utf8') : '';
const current = parse(currentText);

const additions = [];
for (const [key, value] of example) {
  if (current.has(key)) continue;
  additions.push(`${key}=${GENERATED[key] ? GENERATED[key]() : value}`);
}

if (additions.length === 0) {
  console.log('.env already has every variable from .env.example.');
} else {
  const prefix = currentText && !currentText.endsWith('\n') ? '\n' : '';
  appendFileSync('.env', `${prefix}\n# Added by pnpm env:init\n${additions.join('\n')}\n`);
  console.log(
    `Added ${additions.length} variables to .env: ${additions.map((l) => l.split('=')[0]).join(', ')}`,
  );
}
