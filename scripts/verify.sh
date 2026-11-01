#!/usr/bin/env sh
# Everything CI runs, on this machine, for one commit (B250): `pnpm verify [commit]` (default HEAD).
# On success it pushes the tag verified/<sha>, and the Deploy workflow then skips CI for that commit
# (about 9 minutes and 9 Actions minutes instead of 31 and 44). A Mac runs the suite about ten times faster
# than a free GitHub runner.
#
# Like CI: a clean worktree of the commit (uncommitted edits never count), UTC, CI's dummy environment, no
# .env. Its own databases and ports, so it never resets another session's or the dev database.
# Needs: the docker compose test Postgres on 5433 and Mailpit on 1025 (`docker compose up -d`), psql,
# Docker (Azurite) and terraform.
set -eu
root=$(git rev-parse --show-toplevel)
sha=$(git -C "$root" rev-parse "${1:-HEAD}^{commit}")
short=$(printf %.8s "$sha")
work=$(mktemp -d)
src="$work/marsa"
azurite=marsa-verify-azurite-$$
cleanup() {
  docker rm -f "$azurite" >/dev/null 2>&1 || true
  git -C "$root" worktree remove --force "$src" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT INT TERM

step() { printf '\n==> %s\n' "$1"; }

step "Verifying $short in a clean worktree"
git -C "$root" worktree add --detach --force "$src" "$sha" >/dev/null
cd "$src"

# CI's environment (.github/workflows/ci.yml): dummy values for tests only, never real secrets.
export TZ=UTC CI=1
export APP_ENV=test AI_PROVIDER=fake LOG_LEVEL=warn TURBO_TELEMETRY_DISABLED=1 NEXT_TELEMETRY_DISABLED=1
export AUTH_SECRET=ci-only-auth-secret-not-used-anywhere-else-0000
export ENCRYPTION_KEY=Y2ktb25seS1lbmNyeXB0aW9uLWtleS0zMi1ieXRlcyE=
pg=postgres://marsa:marsa@localhost:5433
export TEST_DATABASE_URL="$pg/marsa_verify" DATABASE_URL="$pg/marsa_verify"
export SCENARIOS_DATABASE_URL="$pg/marsa_verify_scenarios"
export E2E_PORT=3130 E2E_WORKER_PORT=3132 SCENARIOS_PORT=3230 SCENARIOS_WORKER_PORT=3232
export APP_URL=http://localhost:$E2E_PORT
for db in marsa_verify marsa_verify_scenarios; do
  psql "$pg/postgres" -tAc "select 1 from pg_database where datname = '$db'" | grep -q 1 ||
    psql "$pg/postgres" -qc "create database $db"
done

step "Install"
pnpm install --frozen-lockfile --prefer-offline --reporter=silent

step "Format, lint, typecheck, unit tests, audit"
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm audit --prod --audit-level critical

step "Terraform format and validate"
(cd infra/terraform && terraform fmt -check -recursive -diff && terraform init -backend=false -input=false >/dev/null &&
  terraform validate)

step "Integration tests and AI evals"
pnpm --filter @marsa/db exec tsx src/scripts/migrate.ts
docker run -d --rm --name "$azurite" -p 10010:10000 mcr.microsoft.com/azure-storage/azurite:3.35.0 \
  azurite-blob --blobHost 0.0.0.0 --skipApiVersionCheck --loose >/dev/null
# Azurite's published development account (the same for everyone), not a secret.
export AZURITE_CONNECTION_STRING="DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;AccountKey=Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==;BlobEndpoint=http://127.0.0.1:10010/devstoreaccount1;"
pnpm test:integration
pnpm --filter @marsa/db exec tsx src/scripts/migrate.ts
pnpm eval --provider fake --report-dir "$work/evals"

step "Build, bundle secret scan"
pnpm build
for value in "$AUTH_SECRET" "$ENCRYPTION_KEY" "$DATABASE_URL"; do
  if grep -rqF -- "$value" apps/web/.next/static; then
    echo "A server-only value leaked into apps/web/.next/static"
    exit 1
  fi
done

step "End to end (desktop and mobile), seed:verify, demo scenarios"
pnpm --filter @marsa/db exec tsx src/scripts/migrate.ts
pnpm e2e
pnpm seed:verify
pnpm demo:check

step "Passed: tagging verified/$short"
git -C "$root" tag -f "verified/$sha" "$sha" >/dev/null
git -C "$root" push -q -f origin "refs/tags/verified/$sha"
echo "Deploy skips CI for $short: gh workflow run deploy.yml -f environment=demo"
