import { approvalsRepo } from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAddinUser } from '@/lib/addin-auth';
import { tracedRoute } from '@/lib/request-context';
import { businessNow, notifier } from '@/lib/server';

const Body = z.object({
  approvalId: z.uuid(),
  userId: z.uuid(),
  note: z.string().trim().max(500).default(''),
});

// POST /api/addin/escalate: the approval goes to a chosen manager with a note, who is told through
// internalNotify (D4: the only way the app writes to its own people).
export const POST = tracedRoute(async (request: Request) => {
  const auth = await requireAddinUser(request);
  if ('response' in auth) return auth.response;
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: 'Choose who decides.' }, { status: 400 });
  const done = await approvalsRepo.escalateApproval(auth.scope, {
    id: body.data.approvalId,
    toUserId: body.data.userId,
    note: body.data.note,
    byName: auth.user.name,
    byUserId: auth.user.id,
    now: await businessNow(auth.scope),
  });
  if (!done)
    return NextResponse.json(
      { error: 'This approval was already decided, or that person cannot decide it.' },
      { status: 409 },
    );
  await notifier().notify({
    tenantId: auth.user.tenantId,
    recipients: [{ userId: body.data.userId }],
    channels: ['in_app', 'email'],
    kind: 'escalation',
    title: `${auth.user.name} asked you to decide: ${done.title}`,
    body: body.data.note || null,
    link: `/app/approvals/${body.data.approvalId}`,
    traceId: currentTraceId(),
  });
  return NextResponse.json({ status: 'escalated', to: done.toName });
});
