import { createServer, type Server } from 'node:http';

export interface HealthState {
  instanceId: string;
  version: string;
  queueStarted: boolean;
  lastBeatAt: Date | null;
}

/**
 * Healthy only when the queue runs and the last heartbeat write succeeded recently: a worker whose
 * database is down must fail its probe so the platform restarts it.
 */
export function isHealthy(state: HealthState, now: Date, maxAgeMs: number): boolean {
  return (
    state.queueStarted && state.lastBeatAt !== null && now.getTime() - state.lastBeatAt.getTime() <= maxAgeMs
  );
}

/** Tiny internal HTTP server for the container liveness probe (07-observability §6). */
export function startHealthServer(
  port: number,
  state: () => HealthState,
  healthy: () => boolean,
): Promise<Server> {
  const server = createServer((req, res) => {
    if (req.url !== '/health') {
      res.writeHead(404).end();
      return;
    }
    const s = state();
    const ok = healthy();
    res.writeHead(ok ? 200 : 503, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        status: ok ? 'ok' : s.queueStarted ? 'unhealthy' : 'starting',
        service: 'worker',
        instanceId: s.instanceId,
        version: s.version,
        lastBeatAt: s.lastBeatAt?.toISOString() ?? null,
      }),
    );
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, () => resolve(server));
  });
}
