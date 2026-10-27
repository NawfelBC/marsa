// A fixed-window rate limiter (10-testing §6.4) for the requests that cost AI or sit behind a link:
// Ask, the kiosk phone, the Outlook add-in, the demo sign-in. In memory per web process: enough for one instance, and a
// restart only forgives early. Sign-in has its own lock in the database (login_attempts).

export interface Limit {
  /** Requests allowed per window. */
  max: number;
  windowMs: number;
}

export class RateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  constructor(private readonly maxKeys = 10_000) {}

  /** Counts one request for the key; false once it is over the limit for the current window. */
  take(key: string, limit: Limit, nowMs: number): { ok: boolean; retryAfterMs: number } {
    const hit = this.hits.get(key);
    if (!hit || hit.resetAt <= nowMs) {
      if (this.hits.size >= this.maxKeys) this.prune(nowMs);
      this.hits.set(key, { count: 1, resetAt: nowMs + limit.windowMs });
      return { ok: true, retryAfterMs: 0 };
    }
    hit.count += 1;
    return hit.count <= limit.max
      ? { ok: true, retryAfterMs: 0 }
      : { ok: false, retryAfterMs: hit.resetAt - nowMs };
  }

  /** Whether the key already used its whole allowance this window, without counting a request. */
  spent(key: string, limit: Limit, nowMs: number): boolean {
    const hit = this.hits.get(key);
    return hit !== undefined && hit.resetAt > nowMs && hit.count >= limit.max;
  }

  private prune(nowMs: number) {
    for (const [key, hit] of this.hits) if (hit.resetAt <= nowMs) this.hits.delete(key);
    // Still full of live windows: drop the oldest half rather than grow without bound.
    if (this.hits.size >= this.maxKeys)
      [...this.hits.keys()].slice(0, this.maxKeys / 2).forEach((k) => this.hits.delete(k));
  }
}

export const LIMITS = {
  /** A question to the Knowledge Officer is an AI call. */
  ask: { max: 20, windowMs: 60_000 },
  /** The kiosk link is unauthenticated beyond its token. */
  kiosk: { max: 30, windowMs: 60_000 },
  /** The Outlook add-in reads, approves and inserts. */
  addin: { max: 120, windowMs: 60_000 },
  /** The private demo link signs in without a password and its crew spends AI (per IP). */
  demoLogin: { max: 10, windowMs: 60 * 60_000 },
  /** Opening the login page with a `?demo=` key checks it: no guessing the key through the page. */
  demoLink: { max: 30, windowMs: 60 * 60_000 },
  /**
   * Failed sign-ins from one IP across every email (B123): password spraying, or locking many users
   * out. Only failures count, so an office behind one address signing in each morning is never slowed.
   */
  loginFailures: { max: 30, windowMs: 15 * 60_000 },
} satisfies Record<string, Limit>;
