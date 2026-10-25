import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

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
  poweredByHeader: false,
  transpilePackages: ['@marsa/ui', '@marsa/core', '@marsa/observability'],
  serverExternalPackages: ['pino', 'pino-pretty'],
  // Scanned supplier invoices are uploaded through a Server Action (up to 25 MB, 04-architecture §11).
  experimental: { serverActions: { bodySizeLimit: '26mb' } },
  env: {
    MARSA_VERSION: process.env.MARSA_VERSION || '0.0.0',
    MARSA_COMMIT: process.env.MARSA_COMMIT || gitCommit(),
  },
  // Baseline headers; the full CSP (with the Outlook add-in exception) arrives with the security pass in M13.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
};

export default nextConfig;
