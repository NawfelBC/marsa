import { exportsRepo, writeAudit } from '@marsa/db';
import { Zip, ZipDeflate, strToU8 } from 'fflate';
import { NextResponse } from 'next/server';
import { requireAppUser } from '@/lib/session';
import { businessNow, env, storage } from '@/lib/server';
import { toCsv } from '../_lib/csv';

// "Export all data" (02 §2.11): the owner (or the operator acting as the owner, who confirms) downloads
// every table as CSV and JSON plus the company's files, in one zip streamed as it is built, so a large
// export neither holds the files in memory nor blocks other requests. Audited; no secrets (exportsRepo).

/** Files above this total are listed in files.json but not copied into the zip. */
const MAX_FILE_BYTES = 250 * 1024 * 1024;

export async function POST(request: Request) {
  // Only a form on Marsa's own pages may ask (same origin as APP_URL, also behind a proxy).
  const origin = request.headers.get('origin');
  if (
    origin &&
    origin !== new URL(env().APP_URL).origin &&
    new URL(origin).host !== request.headers.get('host')
  )
    return NextResponse.json({ error: 'Refused' }, { status: 403 });
  const { user, scope } = await requireAppUser('/app/settings/data');
  if (user.role !== 'owner')
    return NextResponse.json({ error: 'Only the owner can export all data.' }, { status: 403 });
  if (user.operator && (await request.formData().catch(() => null))?.get('operatorConfirmed') !== 'true')
    return NextResponse.json({ error: `Confirm that you are exporting as ${user.name}.` }, { status: 403 });
  const now = await businessNow(scope);
  const tables = await exportsRepo.tenantExport(scope);
  const files = tables.files ?? [];
  await writeAudit(scope, {
    action: 'data.exported',
    summary: `${user.name} exported all data (${Object.keys(tables).length} tables, ${files.length} files)`,
    subjectType: 'tenant',
    subjectId: scope.tenantId,
  });
  const store = storage();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const zip = new Zip((err, chunk, final) => {
        if (err) return controller.error(err);
        controller.enqueue(chunk);
        if (final) controller.close();
      });
      const add = (name: string, bytes: Uint8Array) => {
        const entry = new ZipDeflate(name, { level: 6 });
        zip.add(entry);
        entry.push(bytes, true);
      };
      try {
        for (const [name, rows] of Object.entries(tables)) {
          add(`tables/${name}.csv`, strToU8(toCsv(rows)));
          add(`tables/${name}.json`, strToU8(JSON.stringify(rows, null, 2)));
        }
        let copied = 0;
        let skipped = 0;
        for (const f of files) {
          const size = Number(f.sizeBytes ?? 0);
          if (copied + size > MAX_FILE_BYTES) {
            skipped += 1;
            continue;
          }
          const object = f.storageKey ? await store.get(String(f.storageKey)) : null;
          if (!object) continue;
          add(
            `files/${String(f.id)}-${String(f.filename ?? 'file').replace(/[^\w.-]+/g, '_')}`,
            object.bytes,
          );
          copied += object.bytes.byteLength;
        }
        add(
          'README.txt',
          strToU8(
            [
              `Export of ${user.tenantName ?? 'your company'} from Marsa, ${now.toISOString()}.`,
              'tables/: every table as CSV and JSON. files/: the documents and attachments.',
              skipped ? `${skipped} files were too large for this download; ask your operator for them.` : '',
            ]
              .filter(Boolean)
              .join('\n'),
          ),
        );
        zip.end();
      } catch (error) {
        controller.error(error);
      }
    },
  });
  const day = now.toISOString().slice(0, 10);
  return new NextResponse(stream, {
    headers: {
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="marsa-export-${day}.zip"`,
      'cache-control': 'no-store',
    },
  });
}
