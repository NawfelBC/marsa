import { canEditSettings } from '@marsa/core/roles';
import { asOperator, forTenant, opsRepo } from '@marsa/db';
import { MAX_ARCHIVE_BYTES } from '@marsa/integrations';
import { currentTraceId, runWithContext } from '@marsa/observability';
import { z } from 'zod';
import type { NextRequest } from 'next/server';
import { startUploadImport } from '@/lib/imports';
import { tracedRoute } from '@/lib/request-context';
import { businessNow, db } from '@/lib/server';
import { getCurrentUser, scopeFor } from '@/lib/session';

// "Import past emails" upload (M14). A route, not a Server Action: an export can be up to 100 MB, and the
// path sits under /api/files, which the proxy leaves alone. Same rights as the rate sheets.

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

/** The host of an Origin header; null for "null" or anything unparseable. */
function hostOf(origin: string): string | null {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}

export const POST = tracedRoute(async (request: NextRequest) => {
  // Only this app's own page may post here (a cross-site form could otherwise ride the session).
  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  if (!origin || hostOf(origin) !== host) return json(403, { error: 'Forbidden' });
  const user = await getCurrentUser();
  if (!user) return json(404, { error: 'Not found' });
  // Rights and size before the body is read: nobody else makes the server hold 100 MB.
  if (user.role !== 'operator') {
    if (!user.tenantId) return json(404, { error: 'Not found' });
    if (user.operator) return json(403, { error: "Import from the company's page in /ops." });
    if (!canEditSettings(user, 'sales'))
      return json(403, { error: 'Only the owner or a sales manager can import past emails.' });
  }
  const length = Number(request.headers.get('content-length') ?? 'NaN');
  if (!Number.isFinite(length) || length > MAX_ARCHIVE_BYTES + 1_000_000)
    return json(413, {
      error: 'The file is over 100 MB. Export fewer weeks at a time, or split the folder.',
    });
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json(400, { error: 'The upload could not be read. Try again.' });
  }
  const file = form.get('file');
  if (!(file instanceof File)) return json(400, { error: 'Choose an export file (.zip or .mbox).' });
  // The operator imports for a company from its /ops page (a shadow run before it signs up).
  let scope;
  if (user.role === 'operator') {
    const tenantId = z.uuid().safeParse(form.get('tenantId'));
    const op = asOperator(db(), { userId: user.id, role: 'operator' }, currentTraceId());
    const tenant = tenantId.success ? await opsRepo.getTenantForOps(op, tenantId.data) : null;
    if (!tenant) return json(404, { error: 'Not found' });
    scope = forTenant(db(), {
      tenantId: tenant.id,
      traceId: currentTraceId(),
      actor: { type: 'operator', userId: user.id, role: 'operator' },
    });
  } else {
    scope = await scopeFor(user);
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const now = await businessNow(scope);
  const tenantScope = scope;
  // The queue takes the company from the context: the operator's request is set to the one chosen.
  const result = await runWithContext({ tenantId: tenantScope.tenantId }, () =>
    startUploadImport(tenantScope, {
      bytes,
      filename: file.name,
      userId: user.role === 'operator' ? null : user.id,
      now,
    }),
  );
  return result.ok ? json(200, result) : json(400, { error: result.error });
});
