import 'server-only';
import { loggablePath } from './loggable-path';
import { logger } from './logger';

let first = true;

/**
 * One line per request: Container Apps keeps no access log of its own. The first request after a start is
 * marked `wake`, which shows what brings a scaled-to-zero web app up and what keeps it up. The path only,
 * never the query string, and no IP address. Azure's health probes are left out: they arrive every few
 * seconds from inside the replica, never wake it, and would take the wake mark.
 */
export function logRequest(request: { method: string; headers: Headers }, pathname: string): void {
  if (pathname === '/api/health' || pathname.startsWith('/api/health/')) return;
  const wake = first;
  first = false;
  logger().info({
    event: 'web.request',
    method: request.method,
    host: request.headers.get('host'),
    path: loggablePath(pathname),
    ua: request.headers.get('user-agent')?.slice(0, 200) ?? null,
    ...(wake ? { wake: true } : {}),
  });
}
