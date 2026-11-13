import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import { documents, files, messages } from '../schema';

/** A file's metadata (and its document type when it is a document), or null outside this tenant. */
export async function getFile(scope: TenantDb, id: string) {
  const rows = await unwrap(scope)
    .select({
      id: files.id,
      storageKey: files.storageKey,
      filename: files.filename,
      mimeType: files.mimeType,
      sizeBytes: files.sizeBytes,
      source: files.source,
      messageId: files.messageId,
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

/**
 * Spreadsheets that came by email and were read as rate sheets, newest first: the files the rate sheet
 * import can start from instead of an upload (02 §2.11.2 step 1).
 */
export async function emailedRateSheets(scope: TenantDb, limit = 8) {
  return unwrap(scope)
    .selectDistinct({
      fileId: files.id,
      filename: files.filename,
      createdAt: files.createdAt,
      fromName: messages.fromName,
      fromAddress: messages.fromAddress,
      subject: messages.subject,
    })
    .from(documents)
    .innerJoin(files, and(eq(files.id, documents.fileId), eq(files.tenantId, documents.tenantId)))
    .leftJoin(messages, and(eq(messages.id, files.messageId), eq(messages.tenantId, files.tenantId)))
    .where(
      tenantWhere(
        scope,
        documents.tenantId,
        eq(documents.docType, 'rate_sheet'),
        sql`${files.filename} ~* '\\.(xlsx|csv)$'`,
      ),
    )
    .orderBy(desc(files.createdAt))
    .limit(limit);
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
      // An operator (an export uploaded on the /ops company page) is no user of the company, so the tenant
      // foreign key would refuse them; the audit entry names who uploaded it.
      uploadedBy: scope.ctx.actor.type === 'operator' ? null : scope.ctx.actor.userId,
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
