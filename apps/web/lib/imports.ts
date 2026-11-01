import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { filesRepo, rateMemoryRepo, tenantsRepo, writeAudit, type TenantDb } from '@marsa/db';
import { archiveKind, MAX_ARCHIVE_BYTES } from '@marsa/integrations';
import { queue } from './queue';
import { storage } from './server';

// "Import past emails" (M14): an export a forwarder hands over (a .zip of .eml files or an .mbox) is
// stored, an import row records its progress, and `history.import` reads it page by page. Shared by
// Settings › Connections and the /ops tenant page. Nothing in it is sent or acted on.

export type StartImport = { ok: true; importId: string } | { ok: false; error: string };

export async function startUploadImport(
  scope: TenantDb,
  input: { bytes: Uint8Array; filename: string; userId: string | null; now: Date },
): Promise<StartImport> {
  if (input.bytes.byteLength === 0) return { ok: false, error: 'Choose an export file (.zip or .mbox).' };
  if (input.bytes.byteLength > MAX_ARCHIVE_BYTES)
    return {
      ok: false,
      error: 'The file is over 100 MB. Export fewer weeks at a time, or split the folder.',
    };
  const kind = archiveKind(input.filename, input.bytes);
  if (!kind)
    return {
      ok: false,
      error: 'Upload a .zip of .eml files or an .mbox file. Outlook .msg files cannot be read yet.',
    };
  const safe =
    input.filename
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^[-.]+/, '')
      .slice(0, 80) || `export.${kind}`;
  const storageKey = `tenants/${scope.tenantId}/imports/${randomUUID()}-${safe}`;
  const mimeType = kind === 'zip' ? 'application/zip' : 'application/mbox';
  await storage().put(storageKey, input.bytes, mimeType);
  const fileId = await filesRepo.createUpload(scope, {
    storageKey,
    filename: input.filename.slice(0, 255),
    mimeType,
    sizeBytes: input.bytes.byteLength,
    sha256: createHash('sha256').update(input.bytes).digest('hex'),
  });
  const rules = await tenantsRepo.getRules(scope);
  const imp = await rateMemoryRepo.createImport(scope, {
    source: 'upload',
    connectionId: await rateMemoryRepo.importConnection(scope),
    fileId,
    filename: input.filename,
    days: rules.pricing.rateMemory.backfillDays,
    startedBy: input.userId,
    now: input.now,
  });
  await writeAudit(scope, {
    action: 'import.started',
    summary: `Past emails imported from ${input.filename}`,
    subjectType: 'import',
    subjectId: imp.id,
  });
  await queue().send('history.import', { importId: imp.id }, { singletonKey: `import:${imp.id}` });
  return { ok: true, importId: imp.id };
}

/** A connected Outlook or Gmail mailbox: Inbox and Sent Items for the tenant's backfill window. */
export async function startMailboxImport(
  scope: TenantDb,
  input: {
    mailboxId: string;
    connectionId: string;
    kind: 'outlook' | 'gmail';
    userId: string | null;
    now: Date;
  },
): Promise<StartImport> {
  const running = await rateMemoryRepo.runningImportFor(scope, input.mailboxId, input.now);
  if (running) return { ok: true, importId: running.id };
  const rules = await tenantsRepo.getRules(scope);
  const imp = await rateMemoryRepo.createImport(scope, {
    source: input.kind,
    connectionId: input.connectionId,
    mailboxId: input.mailboxId,
    days: rules.pricing.rateMemory.backfillDays,
    startedBy: input.userId,
    now: input.now,
  });
  await writeAudit(scope, {
    action: 'import.started',
    summary: `Past emails read from the mailbox (${rules.pricing.rateMemory.backfillDays} days)`,
    subjectType: 'import',
    subjectId: imp.id,
  });
  await queue().send('mail.backfill', { importId: imp.id }, { singletonKey: `import:${imp.id}` });
  return { ok: true, importId: imp.id };
}
