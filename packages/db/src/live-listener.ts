import type { CrewEvent } from '@marsa/core/live';
import pg from 'pg';
import { z } from 'zod';
import { liveRepo } from './repos';
import type { TenantDb } from './scope';

// One LISTEN connection per web process fans the `crew_events` NOTIFY out to the open /api/live streams
// (FEATURES-WOW §0.1). The payload carries only the tenant and the row id; each stream reads the row back
// through its own tenant scope, so a stream can never receive another tenant's event.

const Payload = z.object({ t: z.string(), id: z.number().int() });

type Listener = (id: number) => void;

export interface LiveListener {
  subscribe(tenantId: string, fn: Listener): () => void;
  /** Resolves once LISTEN is active (a stream reads its backlog after this, so nothing falls between). */
  ready(): Promise<void>;
  close(): Promise<void>;
}

export interface LiveListenerOptions {
  /** Called with a short reason when the connection drops (it reconnects by itself). */
  onError?: (reason: string) => void;
  reconnectMs?: number;
}

export function createLiveListener(databaseUrl: string, options: LiveListenerOptions = {}): LiveListener {
  const subscribers = new Map<string, Set<Listener>>();
  let client: pg.Client | null = null;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let markReady: () => void = () => undefined;
  let listening = new Promise<void>((resolve) => (markReady = resolve));

  const connect = async () => {
    if (closed) return;
    const c = new pg.Client({
      connectionString: databaseUrl,
      application_name: 'marsa-live',
      keepAlive: true,
    });
    c.on('notification', (msg) => {
      let raw: unknown = null;
      try {
        raw = JSON.parse(msg.payload ?? 'null');
      } catch {
        return;
      }
      const parsed = Payload.safeParse(raw);
      if (!parsed.success) return;
      for (const fn of subscribers.get(parsed.data.t) ?? []) fn(parsed.data.id);
    });
    c.on('error', (err) => {
      options.onError?.(err.message);
      retry();
    });
    c.on('end', () => {
      if (!closed) retry();
    });
    try {
      await c.connect();
      await c.query('LISTEN crew_events');
      client = c;
      markReady();
    } catch (err) {
      options.onError?.(err instanceof Error ? err.message : String(err));
      await c.end().catch(() => undefined);
      retry();
    }
  };

  const retry = () => {
    if (client) listening = new Promise<void>((resolve) => (markReady = resolve));
    client = null;
    if (closed || timer) return;
    timer = setTimeout(() => {
      timer = null;
      void connect();
    }, options.reconnectMs ?? 2000);
  };

  let started = false;
  const start = () => {
    if (started) return;
    started = true;
    void connect();
  };
  return {
    ready() {
      start();
      return listening;
    },
    subscribe(tenantId, fn) {
      start();
      const set = subscribers.get(tenantId) ?? new Set();
      set.add(fn);
      subscribers.set(tenantId, set);
      return () => {
        set.delete(fn);
        if (set.size === 0) subscribers.delete(tenantId);
      };
    },
    async close() {
      closed = true;
      if (timer) clearTimeout(timer);
      subscribers.clear();
      await client?.end().catch(() => undefined);
    },
  };
}

export interface LiveStreamOptions {
  /** Resume after this event id (Last-Event-ID, or the id the page was rendered at). */
  after: number;
  signal: AbortSignal;
  /** Sent first as an `hello` event: the trace code a "reconnecting" notice shows. */
  traceId: string;
  heartbeatMs?: number;
  /** A reconnect (Last-Event-ID) re-reads this many ids back: a transaction can commit after a higher id. */
  overlap?: number;
}

/**
 * The SSE body for one tenant (FEATURES-WOW §0.1): the missed events after `after`, then every new event
 * as it is committed. Each id from the NOTIFY is read back through the tenant's own scope (`eventById`),
 * so another tenant's event is never even fetched. A reconnect re-sends a short overlap (an event can
 * commit after a higher id); the client drops ids it has seen.
 */
export function openLiveStream(
  scope: TenantDb,
  listener: LiveListener,
  options: LiveStreamOptions,
): ReadableStream {
  const encoder = new TextEncoder();
  let unsubscribe: () => void = () => undefined;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  return new ReadableStream({
    async start(controller) {
      let closed = false;
      const send = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          closed = true;
        }
      };
      const close = () => {
        if (closed) return;
        closed = true;
        unsubscribe();
        if (heartbeat) clearInterval(heartbeat);
        try {
          controller.close();
        } catch {
          // already closed by the client
        }
      };
      options.signal.addEventListener('abort', close);
      const sent = new Set<string>();
      const write = (e: CrewEvent) => {
        if (sent.has(e.id)) return;
        sent.add(e.id);
        if (sent.size > 2000) sent.delete(sent.values().next().value!);
        send(`id: ${e.id}\ndata: ${JSON.stringify(e)}\n\n`);
      };
      // In order: reads run one after another so the client sees events as they were committed. Ids
      // notified before the backlog is written wait for it (the backlog is older).
      let chain = Promise.resolve();
      let pending: number[] | null = [];
      const read = (id: number) => {
        chain = chain.then(async () => {
          const e = await liveRepo.eventById(scope, id).catch(() => null);
          if (e) write(e);
        });
      };
      const enqueueRead = (id: number) => (pending ? pending.push(id) : read(id));
      send(`retry: 3000\nevent: hello\ndata: ${JSON.stringify({ trace: options.traceId })}\n\n`);
      unsubscribe = listener.subscribe(scope.tenantId, enqueueRead);
      // A listener that cannot reconnect must not hold the stream forever: the backlog is read anyway.
      await Promise.race([listener.ready(), new Promise((r) => setTimeout(r, 5000))]);
      if (closed) return;
      const backlog = await liveRepo.eventsSince(
        scope,
        Math.max(0, options.after - (options.overlap ?? 0)),
        500,
      );
      backlog.forEach(write);
      const waiting = pending.sort((x, y) => x - y);
      pending = null;
      waiting.forEach(read);
      // The client may have left while the backlog was read: no heartbeat for a closed stream.
      if (closed) return;
      heartbeat = setInterval(() => send(': ping\n\n'), options.heartbeatMs ?? 20_000);
    },
    cancel() {
      unsubscribe();
      if (heartbeat) clearInterval(heartbeat);
    },
  });
}
