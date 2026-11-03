// Bundles the worker, the workspace packages and their npm dependencies into dist/index.js. Native
// modules cannot be bundled: they stay external, are listed in this package's dependencies, and must be
// installed next to the bundle (the build checks they resolve from here).
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const EXTERNAL = ['pg-native', '@node-rs/argon2', 'sharp'];
const OPTIONAL = new Set(['pg-native']);

await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/index.js',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  logLevel: 'info',
  external: EXTERNAL,
  // CommonJS dependencies bundled into ESM still call require/__dirname.
  banner: {
    js: [
      "import { createRequire as __marsaCreateRequire } from 'node:module';",
      "import { fileURLToPath as __marsaFileURLToPath } from 'node:url';",
      "import { dirname as __marsaDirname } from 'node:path';",
      'const require = __marsaCreateRequire(import.meta.url);',
      'const __filename = __marsaFileURLToPath(import.meta.url);',
      'const __dirname = __marsaDirname(__filename);',
    ].join('\n'),
  },
});

const require = createRequire(import.meta.url);
for (const name of EXTERNAL) {
  if (OPTIONAL.has(name)) continue;
  try {
    require.resolve(name);
  } catch {
    console.error(`External module ${name} does not resolve from apps/worker: add it to dependencies.`);
    process.exit(1);
  }
}
