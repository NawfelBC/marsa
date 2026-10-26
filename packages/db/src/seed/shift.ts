import type { Anchor } from '@marsa/core/anchor';
import { eq, sql } from 'drizzle-orm';
import type { Database } from '../client';
import * as s from '../schema';

// "Make it today" (09 §3.2): every timestamp of the demo tenant moves forward by the same amount and
// every calendar date by the same number of days, without re-seeding, so anything injected during a
// session stays. The new anchor is recorded (`demo.shifted`), which puts the demo clock back on real time.

export interface ShiftResult {
  tables: number;
  columns: number;
}

/** Calendar dates kept inside JSON that screens show (a quote's ready date). */
/** Tables whose times are real, not part of the demo's story. */
const SKIP_TABLES = new Set([
  'user_tokens',
  'login_attempts',
  'worker_heartbeats',
  'job_events',
  'error_events',
  'request_logs',
]);

const JSON_DATES: Array<{ table: string; column: string; key: string }> = [
  { table: 'quotes', column: 'cargo', key: 'readyDate' },
];

export async function shiftDemoTenant(
  db: Database,
  input: {
    tenantId: string;
    deltaMs: number;
    deltaDays: number;
    anchor: Anchor;
    traceId: string;
    operatorId: string | null;
    /** When the move happens: the new anchor row's time, which sets the demo clock. */
    at: Date;
  },
): Promise<ShiftResult> {
  return db.transaction(async (tx) => {
    const [tenant] = await tx
      .select({ isDemo: s.tenants.isDemo })
      .from(s.tenants)
      .where(eq(s.tenants.id, input.tenantId));
    if (!tenant?.isDemo) throw new Error('shiftDemoTenant only moves demo tenants');
    // Every column of a tenant-owned table that holds a moment or a day, read from the catalogue.
    const columns = await tx.execute<{ table_name: string; column_name: string; data_type: string }>(sql`
      select c.table_name, c.column_name, c.data_type
      from information_schema.columns c
      where c.table_schema = 'public'
        and c.data_type in ('timestamp with time zone', 'timestamp without time zone', 'date')
        and exists (
          select 1 from information_schema.columns t
          where t.table_schema = 'public' and t.table_name = c.table_name and t.column_name = 'tenant_id'
        )
      order by c.table_name, c.column_name`);
    const byTable = new Map<string, Array<{ column: string; isDate: boolean }>>();
    for (const r of columns.rows) {
      const list = byTable.get(r.table_name) ?? [];
      list.push({ column: r.column_name, isDate: r.data_type === 'date' });
      byTable.set(r.table_name, list);
    }
    const ident = (name: string) => sql.raw(`"${name.replace(/"/g, '""')}"`);
    const interval = sql.raw(`interval '${Math.round(input.deltaMs)} milliseconds'`);
    const days = Math.round(input.deltaDays);
    let count = 0;
    for (const [table, cols] of byTable) {
      // Sign-in links keep their real expiry: moving them would extend a reset or invite link by days.
      if (SKIP_TABLES.has(table)) continue;
      if (table === 'audit_log') {
        // The audit trail may move only here, only for a demo tenant, only its created_at (0020).
        await tx.execute(sql`set local marsa.allow_audit_shift = 'on'`);
        await tx.execute(
          // The clock rows keep their time: the new anchor row, stamped now, must stay the newest of them.
          sql`update audit_log set created_at = created_at + ${interval} where tenant_id = ${input.tenantId} and action not in ('demo.seeded', 'demo.shifted', 'demo.advanced')`,
        );
        await tx.execute(sql`set local marsa.allow_audit_shift = 'off'`);
        count += 1;
        continue;
      }
      // Dates sit in unique keys (a brief per day, a report per period): moving every row by a day at once
      // would collide mid-statement, so dates go far away first and then to their place.
      const far = sql.raw('100000');
      const first = cols.map((c) =>
        c.isDate
          ? sql`${ident(c.column)} = ${ident(c.column)} + ${far}`
          : sql`${ident(c.column)} = ${ident(c.column)} + ${interval}`,
      );
      await tx.execute(
        sql`update ${ident(table)} set ${sql.join(first, sql`, `)} where tenant_id = ${input.tenantId}`,
      );
      const dates = cols.filter((c) => c.isDate);
      if (dates.length) {
        const back = dates.map(
          (c) => sql`${ident(c.column)} = ${ident(c.column)} - ${far} + ${sql.raw(String(days))}`,
        );
        await tx.execute(
          sql`update ${ident(table)} set ${sql.join(back, sql`, `)} where tenant_id = ${input.tenantId}`,
        );
      }
      count += cols.length;
    }
    for (const j of JSON_DATES) {
      await tx.execute(sql`
        update ${ident(j.table)}
        set ${ident(j.column)} = jsonb_set(${ident(j.column)}, ${sql.raw(`'{${j.key}}'`)},
          to_jsonb(((${ident(j.column)} ->> ${j.key})::date + ${sql.raw(String(days))})::text))
        where tenant_id = ${input.tenantId} and (${ident(j.column)} ->> ${j.key}) ~ '^\\d{4}-\\d{2}-\\d{2}$'`);
    }
    await tx.insert(s.auditLog).values({
      tenantId: input.tenantId,
      actorType: 'operator',
      actorUserId: input.operatorId,
      action: 'demo.shifted',
      summary: `Demo dates moved to today (${input.anchor.date} ${input.anchor.time})`,
      details: { anchor: input.anchor, deltaMs: input.deltaMs, deltaDays: days },
      traceId: input.traceId,
      createdAt: input.at,
    });
    return { tables: byTable.size, columns: count };
  });
}
