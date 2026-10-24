import { createServer, type Server } from 'node:http';

export interface HealthState {
  instanceId: string;
  version: string;
  queueStarted: boolean;
  lastBeatAt: Date | null;
}

/** Tiny internal HTTP server for the container liveness probe (07-observability §6). */
export function startHealthServer(port: number, state: () => HealthState): Promise<Server> {
  const server = createServer((req, res) => {
    if (req.url !== '/health') {
      res.writeHead(404).end();
      return;
    }
    const s = state();
    const healthy = s.queueStarted;
    res.writeHead(healthy ? 200 : 503, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        status: healthy ? 'ok' : 'starting',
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
