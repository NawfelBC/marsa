import { newTraceId } from '@marsa/core/trace';
import { asSystem, recordErrorEvent } from '@marsa/db';
import { parseWhatsAppWebhook, verifyWhatsAppSignature } from '@marsa/integrations';
import { runWithContext } from '@marsa/observability';
import type { NextRequest } from 'next/server';
import { queue } from '@/lib/queue';
import { tracedRoute } from '@/lib/request-context';
import { db, env, logger } from '@/lib/server';

// WhatsApp Cloud API webhook (02 §3.1, §3.9; 04 §4): the subscription check with the verify token, then
// signed deliveries (X-Hub-Signature-256 over the raw body with the app secret). Each message is queued
// as it came and read off the request (whatsapp.inbound); a message delivered twice is one job and is
// stored once by Meta's id.

export const dynamic = 'force-dynamic';

/** Meta's subscription check: echo hub.challenge when the verify token matches. */
export const GET = tracedRoute(async (request: NextRequest) => {
  const sp = request.nextUrl.searchParams;
  const expected = env().META_VERIFY_TOKEN;
  if (!expected || sp.get('hub.mode') !== 'subscribe' || sp.get('hub.verify_token') !== expected)
    return new Response('Forbidden', { status: 403 });
  return new Response((sp.get('hub.challenge') ?? '').slice(0, 200), {
    status: 200,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
});

export const POST = tracedRoute(async (request: NextRequest) => {
  const raw = await request.text();
  const secret = env().META_APP_SECRET;
  if (!secret || !verifyWhatsAppSignature(raw, request.headers.get('x-hub-signature-256'), secret)) {
    logger().warn({ event: 'webhook.whatsapp.signature_mismatch' });
    await recordErrorEvent(asSystem(db()), {
      fingerprint: 'webhook.signature:whatsapp',
      tenantId: null,
      traceId: null,
      service: 'web',
      kind: 'webhook.signature',
      message: secret
        ? 'WhatsApp webhook with a wrong signature'
        : 'WhatsApp webhook received without META_APP_SECRET',
      context: {},
    });
    return new Response(null, { status: 401 });
  }
  let body: unknown = null;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response(null, { status: 400 });
  }
  for (const event of parseWhatsAppWebhook(body).slice(0, 100)) {
    // A new trace per message; the tenant is found by the worker from the business number.
    await runWithContext({ traceId: newTraceId() }, () =>
      queue().send(
        'whatsapp.inbound',
        { event: { ...event, receivedAt: event.receivedAt.toISOString() } },
        { singletonKey: `whatsapp:${event.messageId}`, singletonSeconds: 3600 },
      ),
    );
  }
  // Meta retries anything but 2xx; delivery statuses and other fields need nothing.
  return new Response(null, { status: 200 });
});
