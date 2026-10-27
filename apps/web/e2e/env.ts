import { anchorNow, CANONICAL_ANCHOR } from '@marsa/core/anchor';

// Shared constants for the E2E suite and its web server.
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5433/marsa_test';
export const E2E_PASSWORD = 'e2e-demo-password-2026';
export const MAILPIT_URL = process.env.MAILPIT_URL ?? 'http://localhost:8025';
/** The app's business clock in E2E: the canonical anchor the seed uses (Tue 27 Oct 2026, 09:46 Dubai). */
export const E2E_NOW = anchorNow(CANONICAL_ANCHOR).toISOString();
/** Pinned so tests can compute values signed with it (Graph webhook client states). */
export const E2E_AUTH_SECRET = 'e2e-auth-secret-only-for-playwright-runs-0000';
/** The private demo link's key in E2E (B94): `/login?demo=<key>` shows the one-click demo sign-in. */
export const E2E_DEMO_LOGIN_KEY = 'e2e-private-demo-link-key-0000';
