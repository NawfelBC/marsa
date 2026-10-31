import { asOperator, filesRepo, forTenant, opsRepo } from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { tracedRoute } from '@/lib/request-context';
import { db, storage } from '@/lib/server';
import { getSignedInUser } from '@/lib/session';

// An operator's download of a company's generated report (M14: the shadow-run PDF on /ops). Only an
// operator, only a generated file of that company; anything else is a 404.

const notFound = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });

export const GET = tracedRoute(
  async (_request: NextRequest, { params }: { params: Promise<{ tenantId: string; id: string }> }) => {
    // The operator themself, never one viewing as a client user.
    const user = await getSignedInUser();
    if (!user || user.role !== 'operator') return notFound();
    const { tenantId, id } = await params;
    if (!z.uuid().safeParse(tenantId).success || !z.uuid().safeParse(id).success) return notFound();
    const op = asOperator(db(), { userId: user.id, role: 'operator' }, currentTraceId());
    const tenant = await opsRepo.getTenantForOps(op, tenantId);
    if (!tenant) return notFound();
    const scope = forTenant(db(), {
      tenantId: tenant.id,
      traceId: currentTraceId(),
      actor: { type: 'operator', userId: user.id, role: 'operator' },
    });
    const file = await filesRepo.getFile(scope, id);
    if (!file || file.source !== 'generated' || file.mimeType !== 'application/pdf') return notFound();
    const object = await storage().get(file.storageKey);
    if (!object) return notFound();
    return new Response(Buffer.from(object.bytes), {
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': `attachment; filename="${file.filename.replace(/[^A-Za-z0-9 ._-]/g, '')}"`,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  },
);
