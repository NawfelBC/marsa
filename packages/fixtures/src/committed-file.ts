import { readFile } from 'node:fs/promises';
import { dirname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// The committed fixture PDFs behind some demo documents (FEATURES-WOW §3: the X-ray shows real pages).
// A seeded file's storage key is `fixture/<tenant>/<path under committed/>`; only PDFs under
// `committed/` are ever read, whatever the key says.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'committed');

/** The committed PDF a demo storage key names, or null when the key is not one or the file is absent. */
export async function committedFixture(storageKey: string): Promise<Uint8Array | null> {
  const m = /^fixture\/[0-9a-f-]{36}\/([a-z0-9][a-z0-9/._-]*\.pdf)$/.exec(storageKey);
  if (!m) return null;
  const path = normalize(join(ROOT, m[1]!));
  if (!path.startsWith(ROOT + sep)) return null;
  try {
    return new Uint8Array(await readFile(path));
  } catch {
    return null;
  }
}
