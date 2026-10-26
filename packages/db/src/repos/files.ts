import { and, asc, eq } from 'drizzle-orm';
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

/** The files that came with a message, in the order they were stored. */
export async function filesOfMessage(scope: TenantDb, messageId: string) {
  return unwrap(scope)
    .select({
      id: files.id,
      storageKey: files.storageKey,
      filename: files.filename,
      mimeType: files.mimeType,
      sizeBytes: files.sizeBytes,
    })
    .from(files)
    .where(tenantWhere(scope, files.tenantId, eq(files.messageId, messageId)))
    .orderBy(asc(files.createdAt));
}

/** A file a person uploaded (an invoice on /app/invoices): the bytes are already in storage. */
export async function createUpload(
  scope: TenantDb,
  input: { storageKey: string; filename: string; mimeType: string; sizeBytes: number; sha256: string },
): Promise<string> {
  const [row] = await unwrap(scope)
    .insert(files)
    .values({
      ...input,
      tenantId: scope.tenantId,
      source: 'upload',
      uploadedBy: scope.ctx.actor.userId,
    })
    .returning({ id: files.id });
  return row!.id;
}

/**
 * A file Marsa made (a statement, a filled tender): the bytes are already in storage. The key carries a
 * hash of the bytes, so making the same file again returns the row already there.
 */
export async function createGenerated(
  scope: TenantDb,
  input: { storageKey: string; filename: string; mimeType: string; sizeBytes: number; sha256: string },
): Promise<string> {
  const [row] = await unwrap(scope)
    .insert(files)
    .values({ ...input, tenantId: scope.tenantId, source: 'generated' })
    .onConflictDoNothing({ target: files.storageKey })
    .returning({ id: files.id });
  if (row) return row.id;
  const [existing] = await unwrap(scope)
    .select({ id: files.id })
    .from(files)
    .where(tenantWhere(scope, files.tenantId, eq(files.storageKey, input.storageKey)))
    .limit(1);
  if (!existing) throw new Error('A generated file key belongs to another tenant');
  return existing.id;
}
