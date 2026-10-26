// Raw database access for migrations, the seed and tests only (enforced by ESLint for apps and crew).
export { createDb, type Database, type DbHandle } from './client';
export { MIGRATIONS_FOLDER, runMigrations } from './migrate';
export { handleOf, unwrap as rawDb } from './scope';
export * as schema from './schema';
export { deleteTenantData, seedDemo, type SeedOptions, type SeedResult } from './seed';
export { verifyDemoSeed } from './seed/verify';
export { APP_ROLE, ensureAppRole } from './roles';
