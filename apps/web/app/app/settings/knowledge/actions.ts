'use server';

import { createHash, randomUUID } from 'node:crypto';
import { KNOWLEDGE_SOURCE_KINDS } from '@marsa/core/enums';
import { filesRepo, knowledgeRepo, organizationsRepo, writeAudit } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { queue } from '@/lib/queue';
import { tracedAction } from '@/lib/request-context';
import { storage } from '@/lib/server';
import { requireAppUser } from '@/lib/session';

// Settings › Knowledge (02 §3.13 ingest): the owner and managers add the company's procedures and
// customer rules (typed, or a PDF, Word or text file), read them again, or remove them. Reading runs in
// the worker (`knowledge.ingest`).
// Paths are revalidated as a layout so each source's own page refreshes with the list.

export interface KnowledgeState {
  error: string | null;
  done?: string;
}

const MAX_BYTES = 20 * 1024 * 1024;
const FILE_TYPES = /\.(pdf|docx|txt|md)$/i;

async function editor(formData: FormData) {
  const { user, scope } = await requireAppUser('/app/settings/knowledge');
  if (user.role !== 'owner' && user.role !== 'manager')
    return { denied: 'Only the owner and managers can change the knowledge sources.' } as const;
  if (user.operator && formData.get('operatorConfirmed') !== 'true')
    return { denied: `Confirm that you are acting as ${user.name}.` } as const;
  return { user, scope } as const;
}

const Add = z.object({
  title: z.string().trim().min(2, 'Give the source a title').max(160),
  kind: z.enum(KNOWLEDGE_SOURCE_KINDS),
  organizationId: z.uuid().nullable(),
  text: z.string().max(400_000, 'Paste at most 400,000 characters, or upload the file').nullable(),
});

export const addSourceAction = tracedAction(
  async (_prev: KnowledgeState, formData: FormData): Promise<KnowledgeState> => {
    const e = await editor(formData);
    if ('denied' in e) return { error: e.denied ?? null };
    const parsed = Add.safeParse({
      title: formData.get('title'),
      kind: formData.get('kind'),
      organizationId: formData.get('organizationId') || null,
      text: String(formData.get('text') ?? '').trim() || null,
    });
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check the form' };
    if (parsed.data.kind === 'customer_rule' && !parsed.data.organizationId)
      return { error: 'Choose the customer this rule is about.' };
    if (
      parsed.data.organizationId &&
      !(await organizationsRepo.getOrganization(e.scope, parsed.data.organizationId))
    )
      return { error: 'Choose one of your customers.' };
    const file = formData.get('file');
    let fileId: string | null = null;
    if (file instanceof File && file.size > 0) {
      if (file.size > MAX_BYTES) return { error: `${file.name} is larger than 20 MB.` };
      if (!FILE_TYPES.test(file.name)) return { error: 'Upload a PDF, Word (.docx), text or Markdown file.' };
      const bytes = new Uint8Array(await file.arrayBuffer());
      const safe =
        file.name
          .replace(/[^A-Za-z0-9._-]+/g, '-')
          .replace(/^[-.]+/, '')
          .slice(0, 80) || 'source';
      const storageKey = `uploads/${e.scope.tenantId}/${randomUUID()}/${safe}`;
      await storage().put(storageKey, bytes, file.type || 'application/octet-stream');
      fileId = await filesRepo.createUpload(e.scope, {
        storageKey,
        filename: file.name.slice(0, 200),
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      });
    }
    if (!fileId && !parsed.data.text) return { error: 'Paste the text or upload the file.' };
    const id = await knowledgeRepo.createSource(e.scope, {
      title: parsed.data.title,
      kind: parsed.data.kind,
      fileId,
      textContent: fileId ? null : parsed.data.text,
      organizationId: parsed.data.organizationId,
    });
    await writeAudit(e.scope, {
      action: 'knowledge.source_added',
      summary: `${e.user.name} added "${parsed.data.title}" to the knowledge sources`,
      subjectType: 'knowledge_source',
      subjectId: id,
    });
    await queue().send('knowledge.ingest', { sourceId: id }, { priority: 5 });
    revalidatePath('/app/settings/knowledge', 'layout');
    return { error: null, done: 'Added. The Knowledge Officer is reading it.' };
  },
);

const Id = z.object({ sourceId: z.uuid() });

export const deleteSourceAction = tracedAction(
  async (_prev: KnowledgeState, formData: FormData): Promise<KnowledgeState> => {
    const parsed = Id.safeParse({ sourceId: formData.get('sourceId') });
    if (!parsed.success) return { error: 'This source no longer exists.' };
    const e = await editor(formData);
    if ('denied' in e) return { error: e.denied ?? null };
    const source = await knowledgeRepo.getSource(e.scope, parsed.data.sourceId);
    if (!source || !(await knowledgeRepo.deleteSource(e.scope, source.id)))
      return { error: 'This source no longer exists.' };
    await writeAudit(e.scope, {
      action: 'knowledge.source_removed',
      summary: `${e.user.name} removed "${source.title}" from the knowledge sources`,
      subjectType: 'knowledge_source',
      subjectId: source.id,
    });
    revalidatePath('/app/settings/knowledge', 'layout');
    // From the source's own page: that page no longer exists, so go to the list.
    if (formData.get('afterRemove') === 'list') redirect('/app/settings/knowledge');
    return { error: null, done: 'Removed.' };
  },
);

export const rereadSourceAction = tracedAction(
  async (_prev: KnowledgeState, formData: FormData): Promise<KnowledgeState> => {
    const parsed = Id.safeParse({ sourceId: formData.get('sourceId') });
    if (!parsed.success) return { error: 'This source no longer exists.' };
    const e = await editor(formData);
    if ('denied' in e) return { error: e.denied ?? null };
    const source = await knowledgeRepo.getSource(e.scope, parsed.data.sourceId);
    if (!source) return { error: 'This source no longer exists.' };
    await knowledgeRepo.setSourceStatus(e.scope, source.id, { status: 'processing', now: new Date() });
    await queue().send('knowledge.ingest', { sourceId: source.id }, { priority: 5 });
    revalidatePath('/app/settings/knowledge', 'layout');
    return { error: null, done: 'Reading it again.' };
  },
);
