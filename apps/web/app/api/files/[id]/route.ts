import { filesRepo, tenantsRepo } from '@marsa/db';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { withRequestContext } from '@/lib/request-context';
import { samplePdf } from '@/lib/sample-pdf';
import { storage } from '@/lib/server';
import { getCurrentUser, scopeFor } from '@/lib/session';

// Authenticated file download (02 §2.6): the file must belong to the signed-in user's tenant (or the
// tenant an operator is viewing); anything else is a 404, never a hint that it exists.

const notFound = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });

export function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withRequestContext(async () => {
    const user = await getCurrentUser();
    if (!user || !user.tenantId || user.role === 'operator') return notFound();
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) return notFound();
    const scope = await scopeFor(user);
    const file = await filesRepo.getFile(scope, id);
    if (!file) return notFound();
    let object = await storage().get(file.storageKey);
    if (!object) {
      // Demo documents have no original file: serve the sample placeholder for their type.
      const tenant = await tenantsRepo.getTenant(scope);
      if (!tenant.isDemo) return notFound();
      const kind = (file.docType ?? 'document').replace(/_/g, ' ');
      object = {
        bytes: samplePdf(`Sample ${kind}`, file.filename),
        contentType: 'application/pdf',
      };
    }
    const safeName = file.filename.replace(/[^A-Za-z0-9._-]/g, '_');
    return new Response(object.bytes as BodyInit, {
      headers: {
        'content-type': object.contentType,
        'content-disposition': `inline; filename="${safeName}"`,
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  });
}
