import { sql, type SQL } from 'drizzle-orm';
import { bigint, check, numeric, timestamp, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';

// Shared column builders (05-data-model conventions). Column names come from the property names in
// snake_case (the client and drizzle-kit both use `casing: 'snake_case'`).

export const id = () => uuid().primaryKey().defaultRandom();
export const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();
export const updatedAt = () =>
  timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());
export const ts = () => timestamp({ withTimezone: true });

/** Money in integer minor units (fils); JS number is exact up to 2^53, far beyond any freight amount. */
export const money = () => bigint({ mode: 'number' });
/** Weights (kg) and volumes (cbm): numeric(12,3). */
export const measure = () => numeric({ precision: 12, scale: 3, mode: 'number' });
/** Dimensions in cm: numeric(10,2). */
export const dimension = () => numeric({ precision: 10, scale: 2, mode: 'number' });

/** CHECK constraint restricting a text column to the enum values defined in @marsa/core/enums. */
export function enumCheck(
  name: string,
  column: AnyPgColumn,
  values: readonly string[],
): ReturnType<typeof check> {
  const list = sql.raw(values.map((v) => `'${v.replace(/'/g, "''")}'`).join(', '));
  return check(name, sql`${column} in (${list})`);
}

/** Same as enumCheck for a text[] column: every element must be an allowed value. */
export function enumArrayCheck(
  name: string,
  column: AnyPgColumn,
  values: readonly string[],
): ReturnType<typeof check> {
  const list = sql.raw(values.map((v) => `'${v.replace(/'/g, "''")}'`).join(', '));
  return check(name, sql`${column} <@ array[${list}]::text[]`);
}

export const nowSql: SQL = sql`now()`;
