import { createHash } from 'node:crypto';
import { callAi, embedTexts, type AiRuntime } from '@marsa/ai';
import { chunkText } from '@marsa/core/knowledge';
import { filesRepo, knowledgeRepo, writeAudit, type TenantDb } from '@marsa/db';
import { preprocessFile, type FileStorage } from '@marsa/integrations';
import type { Logger } from '@marsa/observability';
import { AiUnavailable } from '../operations-coordinator/process-message';

// `knowledge.ingest` (02 §3.13): a source's text (typed, a PDF's text layer, a Word file, or the pages of
// a scan read by `document.ocr_text`), cut into chunks of about 800 tokens along its headings, each
// embedded and stored with the source's customer when it is a customer rule. At most 2,000 chunks.

export interface KnowledgeDeps {
  scope: TenantDb;
  ai: AiRuntime;
  storage: FileStorage;
  now: Date;
  jobId?: string;
  log?: Logger;
}

const OCR_PAGES = 10;

export type IngestOutcome =
  | { kind: 'not_found' }
  | { kind: 'failed'; reason: string }
  | { kind: 'ready'; chunks: number; truncated: boolean };

async function textOf(
  deps: KnowledgeDeps,
  source: knowledgeRepo.KnowledgeSource,
): Promise<string | { failed: string }> {
  if (source.textContent?.trim()) return source.textContent;
  if (!source.fileId) return { failed: 'The source has no text and no file' };
  const file = await filesRepo.getFile(deps.scope, source.fileId);
  const stored = file ? await deps.storage.get(file.storageKey) : null;
  if (!file || !stored) return { failed: 'The file is no longer stored' };
  if (/^text\/|\.(md|txt)$/i.test(file.mimeType) || /\.(md|txt)$/i.test(file.filename))
    return new TextDecoder().decode(stored.bytes);
  const prepared = await preprocessFile(stored.bytes);
  if (!prepared.ok) return { failed: prepared.error.message };
  if (prepared.value.pageTexts) return prepared.value.pageTexts.join('\n\n');
  // A scan or a photo: the AI reads the pages, ten at a time.
  const pages: string[] = [];
  for (let from = 1; from <= prepared.value.pageCount; from += OCR_PAGES) {
    const to = Math.min(prepared.value.pageCount, from + OCR_PAGES - 1);
    const answer = await callAi(deps.ai, {
      ctx: {
        tenantId: deps.scope.tenantId,
        traceId: deps.scope.ctx.traceId,
        crewRoleKey: 'knowledge_officer',
      },
      promptKey: 'document.ocr_text',
      input: { filename: file.filename, fromPage: from, toPage: to },
      files: [
        {
          fileId: file.id,
          sha256: createHash('sha256').update(stored.bytes).digest('hex'),
          mimeType: prepared.value.ai.mimeType,
          bytes: async () => prepared.value.ai.bytes,
          pageRange: [from, to],
        },
      ],
      subject: { type: 'knowledge_source', id: source.id },
      ...(deps.jobId ? { jobId: deps.jobId } : {}),
    });
    if (!answer.ok) {
      if (answer.error.retryable) throw new AiUnavailable(answer.error.message);
      return { failed: 'The scanned pages could not be read' };
    }
    pages.push(...answer.data.pages.sort((a, b) => a.page - b.page).map((p) => p.text));
  }
  return pages.join('\n\n');
}

export async function ingestSource(deps: KnowledgeDeps, sourceId: string): Promise<IngestOutcome> {
  const { scope, now } = deps;
  const source = await knowledgeRepo.getSource(scope, sourceId);
  if (!source) return { kind: 'not_found' };
  const text = await textOf(deps, source);
  if (typeof text !== 'string' || !text.trim()) {
    const reason = typeof text === 'string' ? 'The source has no text' : text.failed;
    await knowledgeRepo.setSourceStatus(scope, sourceId, { status: 'failed', now });
    return { kind: 'failed', reason };
  }
  const { chunks, truncated } = chunkText(text);
  const embedded = await embedTexts(deps.ai, {
    ctx: { tenantId: scope.tenantId, traceId: scope.ctx.traceId, crewRoleKey: 'knowledge_officer' },
    texts: chunks.map((c) => c.text),
    taskType: 'document',
    subject: { type: 'knowledge_source', id: sourceId },
    ...(deps.jobId ? { jobId: deps.jobId } : {}),
  });
  if (!embedded.ok) {
    if (embedded.error.retryable) throw new AiUnavailable(embedded.error.message);
    await knowledgeRepo.setSourceStatus(scope, sourceId, { status: 'failed', now });
    return { kind: 'failed', reason: embedded.error.message };
  }
  await knowledgeRepo.replaceChunks(
    scope,
    sourceId,
    chunks.map((c, i) => ({
      ordinal: c.index,
      content: c.text,
      embedding: embedded.vectors[i]!,
      metadata: { heading: c.heading, tokens: c.tokens, organizationId: source.organizationId },
    })),
  );
  await knowledgeRepo.setSourceStatus(scope, sourceId, { status: 'ready', chunkCount: chunks.length, now });
  if (truncated)
    await writeAudit(scope, {
      action: 'knowledge.truncated',
      summary: `Knowledge Officer read the first 2,000 parts of "${source.title}": the rest was left out`,
      subjectType: 'knowledge_source',
      subjectId: sourceId,
    });
  return { kind: 'ready', chunks: chunks.length, truncated };
}
