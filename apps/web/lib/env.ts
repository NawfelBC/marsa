import 'server-only';
import { loadEnv, type Env } from '@marsa/core/env';

/** Validated environment for server code. Throws (and the server refuses to start) when invalid. */
export function env(): Env {
  return loadEnv();
}
