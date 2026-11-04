'use server';

import { createHash, randomUUID } from 'node:crypto';
import { isClientRole } from '@marsa/core/roles';
import { advisoriesRepo, filesRepo, tenantsRepo, writeAudit } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { queue } from '@/lib/queue';
import { tracedAction } from '@/lib/request-context';
import { businessNow, storage } from '@/lib/server';
import { requireAppUser } from '@/lib/session';

// Disruption Watch (M16, B264): a person adds a carrier advisory that did not come by email (a PDF from
// the carrier's site, text pasted from a portal), and asks for the notices again when the first run could
// not draft them. Each queues the Shipment Controller's job; nothing is sent from here.

export interface AdvisoryState {
  error: string | null;
  done?: string;
}

const MAX_BYTES = 10 * 1024 * 1024;

async function member(formData: FormData, path: string) {
  const { user, scope } = await requireAppUser(path);
  if (!isClientRole(user.role) && !user.operator) return { denied: 'Only the company’s team can do this.' };
  if (user.operator && formData.get('operatorConfirmed') !== 'true')
    return { denied: `Confirm that you are doing this as ${user.name}.` };
  if ((await tenantsRepo.crewMode(scope, 'shipment_controller')) !== 'normal')
    return { denied: 'The Shipment Controller is not switched on for this company.' };
  return { user, scope, now: await businessNow(scope) };
}

const Added = z.object({
  text: z.string().max(40_000, 'Paste at most 40,000 characters.'),
  requestKey: z.string().min(8).max(80),
});

export const addAdvisoryAction = tracedAction(
  async (_prev: AdvisoryState, formData: FormData): Promise<AdvisoryState> => {
    const parsed = Added.safeParse({
      text: formData.get('text') ?? '',
      requestKey: formData.get('requestKey'),
    });
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check the advisory.' };
    const r = await member(formData, '/app/advisories');
    if ('denied' in r) return { error: r.denied ?? null };
    const file = formData.get('file');
    const hasFile = file instanceof File && file.size > 0;
    const text = parsed.data.text.trim();
    if (!hasFile && text.length < 40) return { error: 'Paste the advisory’s text, or add its PDF.' };
    let fileId: string | null = null;
    if (hasFile) {
      if (file.size > MAX_BYTES) return { error: `${file.name} is larger than 10 MB.` };
      if (file.type !== 'application/pdf') return { error: 'Add the advisory as a PDF.' };
      const bytes = new Uint8Array(await file.arrayBuffer());
      const safeName =
        file.name
          .replace(/[^A-Za-z0-9._-]+/g, '-')
          .replace(/^[-.]+/, '')
          .slice(0, 80) || 'advisory.pdf';
      const storageKey = `uploads/${r.scope.tenantId}/${randomUUID()}/${safeName}`;
      await storage().put(storageKey, bytes, file.type);
      fileId = await filesRepo.createUpload(r.scope, {
        storageKey,
        filename: file.name.slice(0, 200),
        mimeType: file.type,
        sizeBytes: file.size,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      });
    }
    // One per form submit: a double-click reads it once.
    const created = await advisoriesRepo.createAdvisory(r.scope, {
      source: hasFile ? 'upload' : 'pasted',
      messageId: null,
      requestKey: parsed.data.requestKey,
      fileId,
      pastedText: text || null,
      now: r.now,
    });
    if (created.created) {
      await writeAudit(r.scope, {
        action: 'advisory.added',
        summary: `${r.user.name} added a carrier advisory (${hasFile ? 'PDF' : 'pasted text'})`,
        subjectType: 'advisory',
        subjectId: created.id,
      });
      await queue().send(
        'advisory.read',
        { advisoryId: created.id },
        { singletonKey: `advisory:${created.id}`, singletonSeconds: 300 },
      );
    }
    revalidatePath('/app/advisories');
    redirect(`/app/advisories/${created.id}`);
  },
);

export const draftNoticesAction = tracedAction(
  async (_prev: AdvisoryState, formData: FormData): Promise<AdvisoryState> => {
    const id = z.uuid().safeParse(formData.get('advisoryId'));
    if (!id.success) return { error: 'This advisory no longer exists.' };
    const r = await member(formData, `/app/advisories/${id.data}`);
    if ('denied' in r) return { error: r.denied ?? null };
    const advisory = await advisoriesRepo.getAdvisory(r.scope, id.data);
    if (!advisory || advisory.status !== 'read') return { error: 'This advisory has not been read yet.' };
    if (advisory.draftedAt) return { error: 'The notices were drafted already: they are in Approvals.' };
    await queue().send(
      'advisory.draft',
      { advisoryId: advisory.id },
      { singletonKey: `advisory-draft:${advisory.id}`, singletonSeconds: 300 },
    );
    revalidatePath(`/app/advisories/${advisory.id}`);
    return { error: null, done: 'The notices and revised quotes are being drafted. They come to Approvals.' };
  },
);

export const readAgainAction = tracedAction(
  async (_prev: AdvisoryState, formData: FormData): Promise<AdvisoryState> => {
    const id = z.uuid().safeParse(formData.get('advisoryId'));
    if (!id.success) return { error: 'This advisory no longer exists.' };
    const r = await member(formData, `/app/advisories/${id.data}`);
    if ('denied' in r) return { error: r.denied ?? null };
    const advisory = await advisoriesRepo.getAdvisory(r.scope, id.data);
    if (!advisory || !['failed', 'not_advisory'].includes(advisory.status))
      return {
        error: 'Only an advisory that could not be read, or was taken for something else, is read again.',
      };
    await advisoriesRepo.saveReading(r.scope, advisory.id, { status: 'reading', error: null, now: r.now });
    await queue().send(
      'advisory.read',
      { advisoryId: advisory.id },
      { singletonKey: `advisory-again:${advisory.id}`, singletonSeconds: 60 },
    );
    revalidatePath(`/app/advisories/${advisory.id}`);
    return { error: null, done: 'Reading it again.' };
  },
);
