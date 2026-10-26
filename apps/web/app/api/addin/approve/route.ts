import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAddinUser } from '@/lib/addin-auth';
import { queue } from '@/lib/queue';
import { tracedRoute } from '@/lib/request-context';
import { decide } from '../_lib/decide';

const Body = z.object({ approvalId: z.uuid(), checksConfirmed: z.boolean().optional() });

// POST /api/addin/approve: "Approve & send". The executor sends, never this route (D4).
export const POST = tracedRoute(async (request: Request) => {
  const auth = await requireAddinUser(request);
  if ('response' in auth) return auth.response;
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: 'This approval no longer exists.' }, { status: 400 });
  const result = await decide(auth.scope, auth.user, {
    approvalId: body.data.approvalId,
    checksConfirmed: body.data.checksConfirmed === true,
    asCopy: false,
  });
  if (!result.ok)
    return NextResponse.json(
      result.code === 'confirm_checks' ? { confirmChecks: result.message } : { error: result.message },
      { status: 409 },
    );
  if (result.status === 'approved')
    await queue().send('approval.execute', { approvalId: body.data.approvalId }, { priority: 10 });
  return NextResponse.json({ status: result.status });
});
