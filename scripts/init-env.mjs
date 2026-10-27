// Adds every variable from .env.example that is missing in .env, generating secrets. Existing values are
// never changed; the only edit to an existing line is filling an empty secret (e.g. after
// `cp .env.example .env`), which is always safe (B9).
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const GENERATED = {
  AUTH_SECRET: () => randomBytes(32).toString('base64url'),
  ENCRYPTION_KEY: () => randomBytes(32).toString('base64'),
  DEMO_PASSWORD: () => randomBytes(12).toString('base64url'),
  DEMO_LOGIN_KEY: () => randomBytes(18).toString('base64url'),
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
let text = existsSync('.env') ? readFileSync('.env', 'utf8') : '';
const current = parse(text);

const filled = [];
for (const [key, make] of Object.entries(GENERATED)) {
  if (current.has(key) && current.get(key).trim() === '') {
    text = text.replace(new RegExp(`^${key}=\\s*$`, 'm'), `${key}=${make()}`);
    filled.push(key);
  }
}
if (filled.length > 0) writeFileSync('.env', text);

const additions = [];
for (const [key, value] of example) {
  if (current.has(key)) continue;
  additions.push(`${key}=${GENERATED[key] ? GENERATED[key]() : value}`);
}
if (additions.length > 0) {
  const prefix = text && !text.endsWith('\n') ? '\n' : '';
  appendFileSync('.env', `${prefix}\n# Added by pnpm env:init\n${additions.join('\n')}\n`);
}

if (filled.length > 0) console.log(`Generated values for empty: ${filled.join(', ')}`);
if (additions.length > 0)
  console.log(
    `Added ${additions.length} variables to .env: ${additions.map((l) => l.split('=')[0]).join(', ')}`,
  );
if (filled.length === 0 && additions.length === 0)
  console.log('.env already has every variable from .env.example.');
