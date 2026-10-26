import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAddinUser } from '@/lib/addin-auth';
import { tracedRoute } from '@/lib/request-context';
import { decide } from '../_lib/decide';

const Body = z.object({ approvalId: z.uuid(), checksConfirmed: z.boolean().optional() });

// POST /api/addin/insert: "Insert into reply" (02 §2.15). Sending from Outlook cannot be detected
// reliably, so the approval is marked "copied" when the text goes into the reply, and logged.
export const POST = tracedRoute(async (request: Request) => {
  const auth = await requireAddinUser(request);
  if ('response' in auth) return auth.response;
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: 'This approval no longer exists.' }, { status: 400 });
  const result = await decide(auth.scope, auth.user, {
    approvalId: body.data.approvalId,
    checksConfirmed: body.data.checksConfirmed === true,
    asCopy: true,
  });
  if (!result.ok)
    return NextResponse.json(
      result.code === 'confirm_checks' ? { confirmChecks: result.message } : { error: result.message },
      { status: 409 },
    );
  return NextResponse.json({ status: result.status });
});
