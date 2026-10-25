import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * The recordings directory (packages/fixtures/recordings), found from the working directory upwards: in
 * a Next bundle `import.meta.url` no longer points at this package.
 */
export function findRecordingsDir(from: string = process.cwd()): string | undefined {
  let dir = from;
  for (let i = 0; i < 8; i++) {
    const candidate = join(dir, 'packages', 'fixtures', 'recordings');
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return undefined;
}
