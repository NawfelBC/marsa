#!/bin/sh
# E2E for the polish pass on its own database, ports and Mailpit, so other sessions' runs are untouched.
# Usage: sh ui-audit/scripts/e2e.sh [playwright args…]   (needs `pnpm build` and the Mailpit on 1027/8027)
cd "$(dirname "$0")/../../apps/web" || exit 1
TEST_DATABASE_URL=postgres://marsa:marsa@127.0.0.1:5433/marsa_uiaudit_e2e \
E2E_PORT=3310 E2E_WORKER_PORT=3312 \
SMTP_HOST=127.0.0.1 SMTP_PORT=1027 MAILPIT_URL=http://127.0.0.1:8027 \
exec pnpm exec playwright test "$@"
