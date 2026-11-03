#!/bin/sh
# The audit server: the production build of this checkout on port 3300, against the audit's own seeded
# database (marsa_uiaudit), at the canonical demo clock. Build first (pnpm build).
cd "$(dirname "$0")/../../apps/web" || exit 1
APP_ENV=test \
DATABASE_URL=postgres://marsa:marsa@localhost:5433/marsa_uiaudit \
AUTH_SECRET=e2e-auth-secret-only-for-playwright-runs-0000 \
APP_URL=http://localhost:3300 \
DEMO_PASSWORD=e2e-demo-password-2026 \
DEMO_LOGIN_KEY=e2e-private-demo-link-key-0000 \
APP_NOW=2026-10-27T05:46:00.000Z \
MAILER_DRIVER=smtp SMTP_HOST=127.0.0.1 SMTP_PORT=1026 \
LOG_LEVEL=warn \
exec pnpm exec next start --port 3300
