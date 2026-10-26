import { NextResponse } from 'next/server';
import { requireAddinUser } from '@/lib/addin-auth';
import { queue } from '@/lib/queue';
import { tracedRoute } from '@/lib/request-context';

// POST /api/addin/process: "Process now" for an email Marsa has not seen yet. The mail adapters have no
// fetch-by-id, so the company's mailboxes sync now (one run a minute, B81); the pane asks again after.
export const POST = tracedRoute(async (request: Request) => {
  const auth = await requireAddinUser(request);
  if ('response' in auth) return auth.response;
  await queue().send(
    'mail.sync',
    {},
    { priority: 10, singletonKey: `addin-sync:${auth.user.tenantId}`, singletonSeconds: 60 },
  );
  return NextResponse.json({ status: 'queued' });
});
