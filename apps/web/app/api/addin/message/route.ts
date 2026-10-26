import { NextResponse } from 'next/server';
import { requireAddinUser } from '@/lib/addin-auth';
import { tracedRoute } from '@/lib/request-context';
import { loadPanel } from '../_lib/view';

// GET /api/addin/message?id=<internetMessageId> (02 §2.15).
export const GET = tracedRoute(async (request: Request) => {
  const auth = await requireAddinUser(request);
  if ('response' in auth) return auth.response;
  const id = new URL(request.url).searchParams.get('id') ?? '';
  if (!id.trim() || id.length > 1000) return NextResponse.json({ error: 'No message id' }, { status: 400 });
  return NextResponse.json(await loadPanel(auth.scope, auth.user, id), {
    headers: { 'cache-control': 'no-store' },
  });
});
