import { and, eq } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import { documents, files } from '../schema';

/** A file's metadata (and its document type when it is a document), or null outside this tenant. */
export async function getFile(scope: TenantDb, id: string) {
  const rows = await unwrap(scope)
    .select({
      id: files.id,
      storageKey: files.storageKey,
      filename: files.filename,
      mimeType: files.mimeType,
      sizeBytes: files.sizeBytes,
      docType: documents.docType,
    })
    .from(files)
    .leftJoin(documents, and(eq(documents.fileId, files.id), eq(documents.tenantId, scope.tenantId)))
    .where(tenantWhere(scope, files.tenantId, eq(files.id, id)))
    .limit(1);
  return rows[0] ?? null;
}
