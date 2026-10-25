import { sql } from 'drizzle-orm';
import { unwrap, type TenantDb } from './scope';
import { sequences } from './schema';

/**
 * Next value of a per-tenant counter (shipment refs, quote numbers). Atomic under concurrency: the upsert
 * takes a row lock, so two callers never get the same number.
 */
export async function nextSequenceValue(scope: TenantDb, name: string, start: number): Promise<number> {
  const result = await unwrap(scope)
    .insert(sequences)
    .values({ tenantId: scope.tenantId, name, nextValue: start + 1 })
    .onConflictDoUpdate({
      target: [sequences.tenantId, sequences.name],
      set: { nextValue: sql`${sequences.nextValue} + 1` },
    })
    .returning({ value: sequences.nextValue });
  return result[0]!.value - 1;
}

/** Makes sure the counter will not hand out a value at or below `atLeast` (used after importing history). */
export async function bumpSequenceTo(scope: TenantDb, name: string, atLeast: number): Promise<void> {
  await unwrap(scope)
    .insert(sequences)
    .values({ tenantId: scope.tenantId, name, nextValue: atLeast + 1 })
    .onConflictDoUpdate({
      target: [sequences.tenantId, sequences.name],
      set: { nextValue: sql`greatest(${sequences.nextValue}, ${atLeast + 1})` },
    });
}
