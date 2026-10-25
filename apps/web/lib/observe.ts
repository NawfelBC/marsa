import 'server-only';
import { asSystem, recordErrorEvent, recordRequest } from '@marsa/db';
import { describeError, errorFingerprint, getContext } from '@marsa/observability';
import { db, logger } from './server';

// The web app's writes to request_log and error_events (07 §3, §4.5). Recording never breaks the
// request: a failed write is logged and dropped.

const RECORDED = Symbol.for('marsa.errorRecorded');

/** Next signals redirects and notFound() by throwing; they are outcomes, not errors. */
export function controlFlowStatus(err: unknown): number | null {
  const digest = typeof err === 'object' && err !== null && 'digest' in err ? String(err.digest) : '';
  if (digest.startsWith('NEXT_REDIRECT')) return 303;
  const fallback = /^NEXT_HTTP_ERROR_FALLBACK;(\d{3})$/.exec(digest);
  return fallback ? Number(fallback[1]) : null;
}

export async function logRequest(input: {
  method: string;
  path: string;
  status: number;
  durationMs: number | null;
}): Promise<void> {
  const ctx = getContext();
  if (!ctx) return;
  try {
    await recordRequest(asSystem(db(), ctx.traceId), {
      ...input,
      tenantId: ctx.tenantId ?? null,
      userId: ctx.userId ?? null,
      traceId: ctx.traceId,
    });
  } catch (err) {
    logger().warn({ event: 'request_log.write_failed', err });
  }
}

/**
 * Records an error once, even when Next reports it again through onRequestError; false when it was
 * already recorded (the wrapper that recorded it also wrote the request log row).
 */
export async function logError(
  err: unknown,
  kind: string,
  context: Record<string, unknown>,
  traceId: string | null = getContext()?.traceId ?? null,
): Promise<boolean> {
  if (typeof err === 'object' && err !== null) {
    if (RECORDED in err) return false;
    try {
      Object.defineProperty(err, RECORDED, { value: true });
    } catch {
      // A frozen error is recorded again if Next reports it twice; harmless.
    }
  }
  const { type, message, stack } = describeError(err);
  try {
    await recordErrorEvent(asSystem(db(), traceId ?? undefined), {
      fingerprint: errorFingerprint({ type, message, stack }),
      tenantId: getContext()?.tenantId ?? null,
      traceId,
      service: 'web',
      kind,
      message: `${type}: ${message}`,
      stack: stack ?? null,
      context,
    });
  } catch (writeErr) {
    logger().warn({ event: 'error_events.write_failed', err: writeErr });
  }
  return true;
}

/** Mutating requests and failures are logged; reads that succeed are not (07 §4.2). */
export function shouldLog(method: string, status: number): boolean {
  return method !== 'GET' && method !== 'HEAD' ? true : status >= 500;
}
