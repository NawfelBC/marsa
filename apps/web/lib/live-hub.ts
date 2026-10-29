import 'server-only';
import { createLiveListener, type LiveListener } from '@marsa/db/live-listener';
import { env, logger } from './server';

// One LISTEN connection per web process for every open /api/live stream (FEATURES-WOW §0.1), kept on
// globalThis so dev hot reloads reuse it.

const globalForLive = globalThis as unknown as { __marsaLive?: LiveListener };

export function liveListener(): LiveListener {
  if (!globalForLive.__marsaLive) {
    globalForLive.__marsaLive = createLiveListener(env().DATABASE_URL, {
      onError: (reason) => logger().warn({ event: 'live.listener_error', reason }),
    });
  }
  return globalForLive.__marsaLive;
}
