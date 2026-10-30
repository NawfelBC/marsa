import { canEditSettings } from '@marsa/core/roles';
import type { NextRequest } from 'next/server';
import { startUploadImport } from '@/lib/imports';
import { tracedRoute } from '@/lib/request-context';
import { businessNow } from '@/lib/server';
import { getCurrentUser, scopeFor } from '@/lib/session';

// "Import past emails" upload (M14). A route, not a Server Action: an export can be up to 200 MB, and the
// path sits under /api/files, which the proxy leaves alone. Same rights as the rate sheets.

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

export const POST = tracedRoute(async (request: NextRequest) => {
  // Only this app's own page may post here (a cross-site form could otherwise ride the session).
  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  if (!origin || new URL(origin).host !== host) return json(403, { error: 'Forbidden' });
  const user = await getCurrentUser();
  if (!user || !user.tenantId || user.role === 'operator') return json(404, { error: 'Not found' });
  if (!canEditSettings(user, 'sales'))
    return json(403, { error: 'Only the owner or a sales manager can import past emails.' });
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json(400, { error: 'The upload could not be read. Try again.' });
  }
  const file = form.get('file');
  if (!(file instanceof File)) return json(400, { error: 'Choose an export file (.zip or .mbox).' });
  const scope = await scopeFor(user);
  const result = await startUploadImport(scope, {
    bytes: new Uint8Array(await file.arrayBuffer()),
    filename: file.name,
    userId: user.id,
    now: await businessNow(scope),
  });
  return result.ok ? json(200, result) : json(400, { error: result.error });
});
