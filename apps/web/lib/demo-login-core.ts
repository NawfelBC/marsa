import { createHash, timingSafeEqual } from 'node:crypto';

// The one-click demo sign-in (09-demo §1.2) is private: the login page offers it only when opened with
// the key from DEMO_LOGIN_KEY (`/login?demo=<key>`), and the sign-in action checks the key again, so the
// button's absence is not the only guard. Pure, so it is tested without a server.

export interface DemoLoginConfig {
  appEnv: string;
  key: string | undefined;
  password: string | undefined;
}

/** Whether this server offers the demo sign-in at all: a key and a password are set, never in production. */
export function demoLoginConfigured(config: DemoLoginConfig): boolean {
  return config.appEnv !== 'production' && Boolean(config.key) && Boolean(config.password);
}

/** Whether `given` opens the demo sign-in. Hashing first gives equal lengths for the constant-time compare. */
export function demoKeyMatches(config: DemoLoginConfig, given: unknown): boolean {
  if (!demoLoginConfigured(config) || typeof given !== 'string' || given === '') return false;
  const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();
  return timingSafeEqual(digest(given), digest(config.key!));
}
