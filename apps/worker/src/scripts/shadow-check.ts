import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { zipSync } from 'fflate';
import { currencyExponent } from '@marsa/core/format';
import { scoreObservations, type KeyObservation } from '@marsa/core/rate-memory';
import { newTraceId } from '@marsa/core/trace';
import { rateMemoryRepo } from '@marsa/db';
import { deleteTenantData, rawDb, schema } from '@marsa/db/admin';
import { buildEml, buildKanzaraExport } from '@marsa/fixtures';
import { inArray, like, sql } from 'drizzle-orm';
import { importExport, inShadowContext, shadowReport, shadowScope } from '../shadow-run';
import { arg, shadowResources } from './shadow-common';

// `pnpm shadow-run:check` (M14 §6, part of the gate): the shadow run on the generated 30-day Kanzara Cargo
// export, offline on recorded answers by default, scored against its answer key: precision and recall per
// source kind, with the misses and the false positives. Fails below the thresholds of 10-testing §4.4.
// It runs on a throwaway demo company that it deletes afterwards. `--record` refreshes the recordings;
// `--input` scores other files of the same export (B230).

/** 10-testing §4.4: rate memory from a shadow run. */
export const SHADOW_THRESHOLDS = { precision: 0.9, recall: 0.8 } as const;
/** The gate: the whole run offline in under 5 minutes. */
const MAX_SECONDS = 300;
const OWN = [
  'ops@kanzara-cargo.example',
  'sales@kanzara-cargo.example',
  'imran@kanzara-cargo.example',
  'reema@kanzara-cargo.example',
  'hr@kanzara-cargo.example',
];

// Offline by default: the gate scores the recorded answers; `--provider gemini` scores the live model.
const { db, deps, label } = shadowResources('fake');
const started = Date.now();
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
let failed = false;

// A run that crashed leaves its company behind: cleared first, so its users' emails are free again.
for (const old of await rawDb(db)
  .select({ id: schema.tenants.id })
  .from(schema.tenants)
  .where(like(schema.tenants.slug, 'shadow-check-%'))) {
  await rawDb(db).transaction(async (tx) => deleteTenantData(tx, old.id));
  await rawDb(db)
    .delete(schema.tenants)
    .where(sql`${schema.tenants.id} = ${old.id}`);
}

const suffix = randomUUID().slice(0, 8);
const [tenant] = await rawDb(db)
  .insert(schema.tenants)
  .values({
    name: 'Kanzara Cargo',
    slug: `shadow-check-${suffix}`,
    refPrefix: `SC${suffix.slice(0, 3).toUpperCase()}`,
    package: 'growth',
    isDemo: true,
    timezone: 'Asia/Dubai',
    settings: { invoices: { fx: { base: 'AED', rates: { USD: 3.6725, EUR: 4.02 }, updatedAt: null } } },
  } as never)
  .returning({ id: schema.tenants.id });
const tenantId = tenant!.id;
// The company's own people: an export without folders tells sent mail by them, and their forwards unwrap.
await rawDb(db)
  .insert(schema.users)
  .values(
    OWN.map((email) => ({
      tenantId,
      email,
      name: email.split('@')[0]!,
      role: 'staff',
      department: 'operations',
    })) as never,
  );

try {
  await inShadowContext(tenantId, newTraceId(), async () => {
    const scope = shadowScope(db, tenantId);
    const { entries, key } = await buildKanzaraExport();
    // `--input a.zip,b.zip` (B230): the same export after another route, e.g. made a .pst, read back with
    // `readpst -e` and split by `pnpm export:prepare`, scored against the same answer key.
    const inputs = (arg('input') ?? '')
      .split(',')
      .filter(Boolean)
      .map((p) => resolve(process.env.INIT_CWD ?? process.cwd(), p));
    const uploads = inputs.length
      ? inputs.map((p) => ({ bytes: new Uint8Array(readFileSync(p)), filename: basename(p) }))
      : [{ bytes: kanzaraZip(entries), filename: 'kanzara-cargo-30d.zip' }];
    process.stdout.write(
      `Shadow run check: ${entries.length} emails with ${label}${inputs.length ? ` from ${uploads.map((u) => u.filename).join(', ')}` : ''}\n`,
    );
    const importIds: string[] = [];
    for (const u of uploads) importIds.push(await importExport(deps, scope, { ...u, days: 90 }));
    // One upload: that import's requests; several parts: every past email of this throwaway company.
    const result = await shadowReport(deps, scope, {
      importId: importIds.length === 1 ? importIds[0]! : null,
    });
    const out = resolve(process.env.INIT_CWD ?? process.cwd(), 'storage/exports/shadow-check.pdf');
    mkdirSync(resolve(out, '..'), { recursive: true });
    writeFileSync(out, result.pdf);

    const { rows } = await rateMemoryRepo.listObservations(scope, { timeZone: 'Asia/Dubai', limit: 5_000 });
    const ids = [...new Set(rows.map((o) => o.sourceMessageId))];
    const msgs = ids.length
      ? await rawDb(db)
          .select({ id: schema.messages.id, mid: schema.messages.internetMessageId })
          .from(schema.messages)
          .where(inArray(schema.messages.id, ids))
      : [];
    const midOf = new Map(msgs.map((m) => [m.id, m.mid ?? m.id]));
    const found: KeyObservation[] = rows.map((o) => ({
      kind: o.kind,
      mode: o.mode,
      originCode: o.originCode,
      destinationCode: o.destinationCode,
      equipment: o.equipment,
      unit: o.unit,
      priceMinor: o.priceMinor,
      currency: o.currency,
      sourceMessageId: midOf.get(o.sourceMessageId) ?? o.sourceMessageId,
      sourceKind: o.sourceKind,
    }));
    const expected: KeyObservation[] = key.observations.map((o) => ({
      ...o,
      priceMinor: Math.round(o.price * 10 ** currencyExponent(o.currency)),
    }));
    const score = scoreObservations(expected, found);
    const lines = [
      `Overall: precision ${pct(score.overall.precision)} (${score.overall.matched}/${score.overall.found}), recall ${pct(score.overall.recall)} (${score.overall.matched}/${score.overall.expected})`,
      ...score.bySourceKind.map(
        (k) =>
          `  ${k.sourceKind.padEnd(22)} precision ${pct(k.precision).padStart(6)}  recall ${pct(k.recall).padStart(6)}  (${k.matched} of ${k.expected} expected, ${k.found} found)`,
      ),
      ...(score.misses.length ? ['Misses:', ...score.misses.map((m) => `  - ${describe(m)}`)] : []),
      ...(score.falsePositives.length
        ? ['False positives:', ...score.falsePositives.map((m) => `  + ${describe(m)}`)]
        : []),
      `Requests: ${result.summary.lines[0]}`,
      `Report: ${out}`,
    ];
    process.stdout.write(`${lines.join('\n')}\n`);
    if (
      score.overall.precision < SHADOW_THRESHOLDS.precision ||
      score.overall.recall < SHADOW_THRESHOLDS.recall
    ) {
      process.stderr.write(
        `Below the thresholds: precision ${pct(SHADOW_THRESHOLDS.precision)}, recall ${pct(SHADOW_THRESHOLDS.recall)} (10-testing §4.4)\n`,
      );
      failed = true;
    }
  });
} finally {
  await rawDb(db).transaction(async (tx) => deleteTenantData(tx, tenantId));
  await rawDb(db)
    .delete(schema.tenants)
    .where(sql`${schema.tenants.id} = ${tenantId}`);
  await db.close();
}
const seconds = Math.round((Date.now() - started) / 1000);
process.stdout.write(`Done in ${seconds} s (limit ${MAX_SECONDS} s)\n`);
if (seconds > MAX_SECONDS) failed = true;
process.exit(failed ? 1 : 0);

function kanzaraZip(entries: Awaited<ReturnType<typeof buildKanzaraExport>>['entries']): Uint8Array {
  const files: Record<string, [Uint8Array, { mtime: Date }]> = {};
  for (const e of entries)
    files[`Kanzara Cargo/${e.file}`] = [buildEml(e.email), { mtime: new Date('2026-10-27T00:00:00Z') }];
  return zipSync(files, { level: 6 });
}

function describe(o: KeyObservation): string {
  return `${o.kind} ${o.mode} ${o.originCode}→${o.destinationCode} ${o.equipment ?? o.unit} ${o.currency} ${o.priceMinor / 10 ** currencyExponent(o.currency)} (${o.sourceKind}, ${o.sourceMessageId})`;
}
