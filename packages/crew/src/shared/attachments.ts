import { createHash } from 'node:crypto';
import type { LlmFile } from '@marsa/ai';
import { filesRepo, type TenantDb } from '@marsa/db';
import { preprocessFile, type FileStorage } from '@marsa/integrations';

// The readable text of a message's attachments, for prompts that read replies (a partner's rate sheet in
// Excel, a PDF quotation): spreadsheets and Word files as their text, PDFs by their text layer. Images and
// scans are named only (the prompt is told a file it cannot read is there).

const MAX_CHARS = 12_000;

export async function attachmentText(
  scope: TenantDb,
  storage: FileStorage,
  messageId: string,
  options: { only?: string[] } = {},
): Promise<string | null> {
  const parts: string[] = [];
  const all = await filesRepo.filesOfMessage(scope, messageId);
  for (const f of options.only ? all.filter((x) => options.only!.includes(x.id)) : all) {
    const stored = await storage.get(f.storageKey);
    const prepared = stored ? await preprocessFile(stored.bytes) : null;
    if (!prepared?.ok) {
      parts.push(`[${f.filename}: could not be read]`);
      continue;
    }
    const file = prepared.value;
    const text =
      file.kind === 'spreadsheet' || file.kind === 'word'
        ? new TextDecoder().decode(file.ai.bytes)
        : file.pageTexts
          ? file.pageTexts.join('\n')
          : null;
    parts.push(text ? `--- ${f.filename} ---\n${text}` : `[${f.filename}: an image or scan, not read here]`);
  }
  return parts.length ? parts.join('\n\n').slice(0, MAX_CHARS) : null;
}

/**
 * A message's images (a WhatsApp screenshot a person added, a photo of a rate sheet), as files the model
 * can read (B252). PDFs and spreadsheets are read as text by `attachmentText`; at most `max` images.
 */
export async function attachmentImages(
  scope: TenantDb,
  storage: FileStorage,
  messageId: string,
  max = 3,
): Promise<LlmFile[]> {
  const out: LlmFile[] = [];
  for (const f of await filesRepo.filesOfMessage(scope, messageId)) {
    if (out.length >= max) break;
    const stored = await storage.get(f.storageKey);
    const prepared = stored ? await preprocessFile(stored.bytes) : null;
    if (!prepared?.ok || prepared.value.kind !== 'image') continue;
    const bytes = prepared.value.ai.bytes;
    out.push({
      fileId: f.id,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      mimeType: prepared.value.ai.mimeType,
      bytes: async () => bytes,
    });
  }
  return out;
}
