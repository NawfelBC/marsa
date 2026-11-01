import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { newTraceId } from '@marsa/core/trace';
import { inShadowContext, importExport, shadowReport, shadowScope } from '../shadow-run';
import { arg, shadowResources } from './shadow-common';

// `pnpm shadow-run --tenant <id> --input <zip|mbox> [--days 90] [--out ./storage/exports/shadow-<tenant>.pdf]
//                  [--provider gemini|fake] [--record]` (M14 §5): imports the export as upload history for the
// tenant, reads it for rate memory, prices every past quote request in a dry run and writes the report PDF.
// Nothing is sent, and no quote, approval or task is created.

const tenantId = arg('tenant');
const input = arg('input');
if (!tenantId || !input) {
  process.stderr.write(
    'Usage: pnpm shadow-run --tenant <id> --input <export.zip|export.mbox> [--days 90] [--out file.pdf]\n',
  );
  process.exit(2);
}
const root = resolve(process.env.INIT_CWD ?? process.cwd());
const days = Number(arg('days') ?? 90);
const out = resolve(root, arg('out') ?? `storage/exports/shadow-${tenantId}.pdf`);
const { db, deps, label } = shadowResources();
const started = Date.now();
const traceId = newTraceId();
try {
  await inShadowContext(tenantId, traceId, async () => {
    const scope = shadowScope(db, tenantId);
    const bytes = new Uint8Array(readFileSync(resolve(root, input)));
    process.stdout.write(`Shadow run for ${tenantId} on ${basename(input)} with ${label}\n`);
    const importId = await importExport(deps, scope, { bytes, filename: basename(input), days });
    const result = await shadowReport(deps, scope, { importId });
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, result.pdf);
    process.stdout.write(
      `${result.summary.lines.join('\n')}\n${result.observations.length} prices in rate memory.\nWrote ${out} in ${Math.round((Date.now() - started) / 1000)} s\n`,
    );
  });
} finally {
  await db.close();
}
