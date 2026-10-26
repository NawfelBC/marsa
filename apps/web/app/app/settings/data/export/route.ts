import { writeAudit, exportsRepo } from '@marsa/db';
import { strToU8, zipSync } from 'fflate';
import { NextResponse } from 'next/server';
import { requireAppUser } from '@/lib/session';
import { businessNow, storage } from '@/lib/server';
import { toCsv } from '../_lib/csv';

// "Export all data" (02 §2.11): the owner (or the operator acting as the owner) downloads every table as
// CSV and JSON plus the company's files, in one zip. Audited; secrets are never in it (exportsRepo).

/** Files above this total are listed in files.json but not copied into the zip. */
const MAX_FILE_BYTES = 250 * 1024 * 1024;

export async function POST(request: Request) {
  // A download that changes nothing still writes the audit: only a form on Marsa's own pages may ask.
  const origin = request.headers.get('origin');
  if (origin && new URL(origin).host !== request.headers.get('host'))
    return NextResponse.json({ error: 'Refused' }, { status: 403 });
  const { user, scope } = await requireAppUser('/app/settings/data');
  if (user.role !== 'owner' && !user.operator)
    return NextResponse.json({ error: 'Only the owner can export all data.' }, { status: 403 });
  const now = await businessNow(scope);
  const tables = await exportsRepo.tenantExport(scope);
  const entries: Record<string, Uint8Array> = {};
  for (const [name, rows] of Object.entries(tables)) {
    entries[`tables/${name}.csv`] = strToU8(toCsv(rows));
    entries[`tables/${name}.json`] = strToU8(JSON.stringify(rows, null, 2));
  }
  let copied = 0;
  const skipped: string[] = [];
  const store = storage();
  for (const f of tables.files ?? []) {
    const size = Number(f.sizeBytes ?? 0);
    const key = String(f.storageKey ?? '');
    if (copied + size > MAX_FILE_BYTES) {
      skipped.push(String(f.id));
      continue;
    }
    const object = key ? await store.get(key) : null;
    if (!object) continue;
    entries[`files/${String(f.id)}-${String(f.filename ?? 'file').replace(/[^\w.-]+/g, '_')}`] = object.bytes;
    copied += object.bytes.byteLength;
  }
  entries['README.txt'] = strToU8(
    [
      `Export of ${user.tenantName ?? 'your company'} from Marsa, ${now.toISOString()}.`,
      'tables/: every table as CSV and JSON. files/: the documents and attachments.',
      skipped.length
        ? `${skipped.length} files were too large for this download; ask your operator for them.`
        : '',
    ]
      .filter(Boolean)
      .join('\n'),
  );
  await writeAudit(scope, {
    action: 'data.exported',
    summary: `${user.name} exported all data (${Object.keys(tables).length} tables, ${Object.keys(entries).filter((k) => k.startsWith('files/')).length} files)`,
    subjectType: 'tenant',
    subjectId: scope.tenantId,
  });
  const zip = zipSync(entries, { level: 6 });
  const day = now.toISOString().slice(0, 10);
  return new NextResponse(Buffer.from(zip), {
    headers: {
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="marsa-export-${day}.zip"`,
      'cache-control': 'no-store',
    },
  });
}
