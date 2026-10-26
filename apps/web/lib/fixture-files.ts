import 'server-only';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';

// The committed demo files (a tender workbook, the scenario attachments) in packages/fixtures/committed,
// found from the working directory upwards as recordings are. Demo controls only.

let root: string | null | undefined;

function committedDir(): string | null {
  if (root !== undefined) return root;
  let dir = process.cwd();
  for (let i = 0; i < 8; i++) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml')))
      return (root = join(dir, 'packages', 'fixtures', 'committed'));
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return (root = null);
}

/** A committed file's bytes by its path under committed/, or null when it is not there. */
export function fixtureFile(path: string): Uint8Array | null {
  const base = committedDir();
  const clean = normalize(path);
  if (!base || clean.startsWith('..') || clean.startsWith('/')) return null;
  const full = join(base, clean);
  return existsSync(full) ? new Uint8Array(readFileSync(full)) : null;
}
