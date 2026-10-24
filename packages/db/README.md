# @marsa/db

Drizzle schema, SQL migrations (committed in `migrations/`), connection handling and, from M1, the tenant-scoped repository helpers that every tenant query must go through.

- `createDb(url)` → `{ db, pool, close }` (node-postgres pool, the same driver pg-boss uses).
- `runMigrations(url)`; `pnpm db:migrate` applies pending migrations using `DATABASE_URL` from the root `.env`.
- `pnpm --filter @marsa/db generate` creates a migration from schema changes (drizzle-kit). Never edit an applied migration; add a new one.
- Integration tests (`*.int.test.ts`) run against the `postgres-test` compose service (`TEST_DATABASE_URL`, default `postgres://marsa:marsa@localhost:5433/marsa_test`).

Depends on `@marsa/core` and `@marsa/observability`.
