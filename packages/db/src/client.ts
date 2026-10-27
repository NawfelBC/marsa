import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema';
import { fromHandle, type Db } from './scope';

export type Database = NodePgDatabase<typeof schema>;

export interface DbHandle {
  db: Database;
  pool: pg.Pool;
  close(): Promise<void>;
}

export interface ConnectOptions {
  max?: number;
  applicationName?: string;
}

/** Raw pool + drizzle instance. Admin use only (migrations, seed, tests); apps use `connect`. */
export function createDb(databaseUrl: string, options: ConnectOptions = {}): DbHandle {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: options.max ?? 10,
    application_name: options.applicationName ?? 'marsa',
    // Without a limit a connect that never gets an answer waits on the OS TCP timeout (about two
    // minutes) and the page hangs that long before failing; keepAlive spots dead pooled connections.
    connectionTimeoutMillis: 10_000,
    keepAlive: true,
  });
  const db = drizzle(pool, { schema, casing: 'snake_case' });
  return { db, pool, close: () => pool.end() };
}

/** Opens a pool and returns the opaque handle apps pass to forTenant / asSystem / asOperator. */
export function connect(databaseUrl: string, options: ConnectOptions = {}): Db {
  return fromHandle(createDb(databaseUrl, options));
}
