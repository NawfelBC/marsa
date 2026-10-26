import { buildOutput } from '@marsa/crew';
import { filesRepo, tenantsRepo, tendersRepo } from '@marsa/db';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { aiRuntime } from '@/lib/ai';
import { tracedRoute, withRequestContext } from '@/lib/request-context';
import { businessNow, logger, notifier, storage } from '@/lib/server';
import { getCurrentUser, scopeFor } from '@/lib/session';

// "Download the filled file" (02 §3.12 step 6): the customer's own workbook with the prices as the grid
// shows them now (a partner's price that came in since is written first; the same lanes give the
// same file). Another tenant's tender is a 404.

const notFound = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });

function handle(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withRequestContext(async () => {
    const user = await getCurrentUser();
    if (!user || !user.tenantId) return notFound();
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) return notFound();
    const scope = await scopeFor(user);
    const found = await tendersRepo.getTender(scope, id);
    if (!found || !found.tender.outputFileId) return notFound();
    const [rules, tenant, now] = await Promise.all([
      tenantsRepo.getRules(scope),
      tenantsRepo.getTenant(scope),
      businessNow(scope),
    ]);
    const built = await buildOutput(
      {
        scope,
        ai: aiRuntime(),
        notifier: notifier(),
        storage: storage(),
        rules,
        now,
        timeZone: tenant.timezone,
        log: logger(),
      },
      id,
    );
    const file = await filesRepo.getFile(scope, built?.fileId ?? found.tender.outputFileId);
    const object = file ? await storage().get(file.storageKey) : null;
    if (!file || !object) return notFound();
    const ascii = file.filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    return new Response(object.bytes as BodyInit, {
      headers: {
        'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'content-disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  });
}

export const GET = tracedRoute(handle);
