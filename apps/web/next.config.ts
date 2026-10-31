import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';
import { securityHeaders } from './lib/security-headers';

// One .env at the repository root for the whole monorepo (B9). Variables already set in the process
// (CI, Playwright, the container) win over the file.
const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const rootEnvFile = `${repoRoot}.env`;
if (existsSync(rootEnvFile)) process.loadEnvFile(rootEnvFile);

function gitCommit(): string {
  try {
    return execSync('git rev-parse --short HEAD', { cwd: repoRoot, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch {
    return 'unknown';
  }
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The dev badge would cover the sidebar's avatar in design comparisons (pnpm design:serve).
  devIndicators: process.env.NEXT_DEV_INDICATORS === 'off' ? false : undefined,
  poweredByHeader: false,
  transpilePackages: ['@marsa/ui', '@marsa/core', '@marsa/observability'],
  serverExternalPackages: ['pino', 'pino-pretty'],
  // Scanned supplier invoices are uploaded through a Server Action (up to 25 MB, 04-architecture §11).
  experimental: {
    serverActions: { bodySizeLimit: '26mb' },
    // The phone's tabs are fetched ahead (B213, app/app/_shell/nav-tab-bar.tsx). A fetched tab opens
    // with its content for 30 s (Next's floor, default 5 min), so a tapped queue is never older than that;
    // any action in the app clears them all at once (tracedAction's revalidatePath).
    staleTimes: { static: 30 },
    // The Docker build sets one CPU so its build workers fit a 2 GB VM (infra/docker/Dockerfile).
    ...(process.env.NEXT_BUILD_CPUS ? { cpus: Number(process.env.NEXT_BUILD_CPUS) } : {}),
  },
  env: {
    MARSA_VERSION: process.env.MARSA_VERSION || '0.0.0',
    MARSA_COMMIT: process.env.MARSA_COMMIT || gitCommit(),
  },
  // The marketing site's analytics reach PostHog EU through our own host (B164). PostHog's paths end in
  // a slash, so Next's trailing-slash redirect is off here and done in proxy.ts for every other path.
  skipTrailingSlashRedirect: true,
  async rewrites() {
    return [
      { source: '/ingest/static/:path*', destination: 'https://eu-assets.i.posthog.com/static/:path*' },
      { source: '/ingest/:path*', destination: 'https://eu.i.posthog.com/:path*' },
    ];
  },
  // Fixed security headers (10-testing §6.4, lib/security-headers.ts): HSTS, and framing refused except
  // for the Outlook add-in (02 §2.15). The per-request CSP with its nonce is set in proxy.ts.
  async headers() {
    return [
      { source: '/((?!addin/|api/files/).*)', headers: securityHeaders({ addin: false }) },
      { source: '/addin/:path*', headers: securityHeaders({ addin: true }) },
      // A stored document may be framed by Marsa's own document viewer only.
      { source: '/api/files/:path*', headers: securityHeaders({ addin: false, sameOriginFrames: true }) },
    ];
  },
};

export default nextConfig;
