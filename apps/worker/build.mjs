// Bundles the worker, the workspace packages and their npm dependencies into dist/index.js, so the
// production image needs no node_modules. Only optional native modules stay external.
import { build } from 'esbuild';

await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/index.js',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  logLevel: 'info',
  external: ['pg-native'],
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
