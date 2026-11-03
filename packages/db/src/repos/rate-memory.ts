import type { ImportSource, Mode, ObservationKind, ObservationStatus } from '@marsa/core/enums';
import { isFreeMailDomain } from '@marsa/core/inbound';
import { IMPORT_READ_STALL_MINUTES, type ObservationRow } from '@marsa/core/rate-memory';
import { addDays, localDateString } from '@marsa/core/time';
import { and, desc, eq, gte, ilike, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { inTransaction, tenantWhere, unwrap, type TenantDb } from '../scope';
import {
  approvals,
  connections,
  files,
  imports,
  mailboxes,
  users,
  messages,
  organizations,
  rateObservations,
  rateSheets,
  rates,
  type ImportCursor,
  type ImportError,
  type ObservationEvidence,
  type RateSurcharge,
} from '../schema';

// Rate memory (M14): history imports and the prices observed in past emails. Observations are evidence:
// pricing reads them through `observationsForLane`, and only `confirmObservation` turns one into a rate.

// ---------- Imports ----------

/** The connection that holds uploaded past emails (`mail_import`), one per tenant, created on first use. */
export async function importConnection(scope: TenantDb): Promise<string> {
  const [existing] = await unwrap(scope)
    .select({ id: connections.id })
    .from(connections)
    .where(tenantWhere(scope, connections.tenantId, eq(connections.kind, 'mail_import')))
    .limit(1);
  if (existing) return existing.id;
  const [row] = await unwrap(scope)
    .insert(connections)
    .values({
      tenantId: scope.tenantId,
      kind: 'mail_import',
      status: 'connected',
      displayName: 'Imported past emails',
    })
    .returning({ id: connections.id });
  return row!.id;
}

export interface ImportRow {
  id: string;
  source: ImportSource;
  status: 'running' | 'done' | 'failed';
  connectionId: string;
  mailboxId: string | null;
  fileId: string | null;
  filename: string | null;
  days: number;
  cursor: ImportCursor;
  startedAt: Date;
  finishedAt: Date | null;
  messagesRead: number;
  messagesStored: number;
  ratesObserved: number;
  errors: ImportError[];
  startedBy: string | null;
}

const importColumns = {
  id: imports.id,
  source: imports.source,
  status: imports.status,
  connectionId: imports.connectionId,
  mailboxId: imports.mailboxId,
  fileId: imports.fileId,
  filename: imports.filename,
  days: imports.days,
  cursor: imports.cursor,
  startedAt: imports.startedAt,
  finishedAt: imports.finishedAt,
  messagesRead: imports.messagesRead,
  messagesStored: imports.messagesStored,
  ratesObserved: imports.ratesObserved,
  errors: imports.errors,
  startedBy: imports.startedBy,
  updatedAt: imports.updatedAt,
};

export async function createImport(
  scope: TenantDb,
  input: {
    source: ImportSource;
    connectionId: string;
    mailboxId?: string | null;
    fileId?: string | null;
    filename?: string | null;
    days: number;
    startedBy?: string | null;
    now: Date;
  },
): Promise<ImportRow> {
  const [row] = await unwrap(scope)
    .insert(imports)
    .values({
      tenantId: scope.tenantId,
      source: input.source,
      connectionId: input.connectionId,
      mailboxId: input.mailboxId ?? null,
      fileId: input.fileId ?? null,
      filename: input.filename?.slice(0, 255) ?? null,
      days: input.days,
      startedBy: input.startedBy ?? null,
      startedAt: input.now,
    })
    .returning(importColumns);
  return row!;
}

/** A backfill already running for the mailbox (one at a time: a second "Import" joins it). */
export async function runningImportFor(
  scope: TenantDb,
  mailboxId: string,
  now: Date = new Date(),
): Promise<ImportRow | null> {
  // One that has not moved for IMPORT_READ_STALL_MINUTES gave up: a new import may start.
  const alive = new Date(now.getTime() - IMPORT_READ_STALL_MINUTES * 60_000);
  const [row] = await unwrap(scope)
    .select(importColumns)
    .from(imports)
    .where(
      tenantWhere(
        scope,
        imports.tenantId,
        eq(imports.mailboxId, mailboxId),
        eq(imports.status, 'running'),
        gte(imports.updatedAt, alive),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function getImport(scope: TenantDb, id: string): Promise<ImportRow | null> {
  const [row] = await unwrap(scope)
    .select(importColumns)
    .from(imports)
    .where(tenantWhere(scope, imports.tenantId, eq(imports.id, id)))
    .limit(1);
  return row ?? null;
}

/** An import as listed, with what its progress needs: emails still to read for prices and the latest read. */
export interface ImportListRow extends ImportRow {
  pending: number;
  lastReadAt: Date | null;
}

export async function listImports(scope: TenantDb, limit = 20): Promise<ImportListRow[]> {
  const rows = await unwrap(scope)
    .select({
      ...importColumns,
      // Plain names: drizzle leaves a column of a one-table select unqualified, which inside the subquery
      // would name the message's own column.
      // An email set aside as it was stored (a duplicate) is never read for prices: not waited for.
      pending: sql<number>`(select count(*)::int from messages m where m.tenant_id = imports.tenant_id and m.import_id = imports.id and m.rates_read_at is null and m.status <> 'ignored')`,
      lastReadAt: sql<
        string | null
      >`(select max(m.rates_read_at) from messages m where m.tenant_id = imports.tenant_id and m.import_id = imports.id)`,
    })
    .from(imports)
    .where(tenantWhere(scope, imports.tenantId))
    .orderBy(desc(imports.startedAt))
    .limit(limit);
  return rows.map((r) => ({ ...r, lastReadAt: r.lastReadAt ? new Date(r.lastReadAt) : null }));
}

/**
 * Rate memory is finished with a past email (ignored, nothing to read, or its prices read), or, with
 * null, it is to be read again ("Re-run extraction"). Live mail is never marked.
 */
export async function markRatesRead(scope: TenantDb, messageId: string, at: Date | null): Promise<void> {
  await unwrap(scope)
    .update(messages)
    .set({ ratesReadAt: at })
    .where(
      tenantWhere(
        scope,
        messages.tenantId,
        eq(messages.id, messageId),
        inArray(messages.source, ['history', 'upload']),
      ),
    );
}

/** One page of an import done: the counters move by what it read and stored, the cursor to the next page. */
export async function recordImportPage(
  scope: TenantDb,
  id: string,
  input: { read: number; stored: number; cursor?: ImportCursor; errors?: ImportError[]; now: Date },
): Promise<void> {
  await unwrap(scope)
    .update(imports)
    .set({
      messagesRead: sql`${imports.messagesRead} + ${input.read}`,
      messagesStored: sql`${imports.messagesStored} + ${input.stored}`,
      ...(input.cursor ? { cursor: input.cursor } : {}),
      // At most the 50 latest errors: a broken export must not grow the row without bound.
      ...(input.errors?.length
        ? {
            errors: sql`(select coalesce(jsonb_agg(e), '[]'::jsonb) from (select e from jsonb_array_elements(${imports.errors} || ${JSON.stringify(input.errors)}::jsonb) e offset greatest(jsonb_array_length(${imports.errors}) + ${input.errors.length} - 50, 0)) x)`,
          }
        : {}),
      updatedAt: input.now,
    })
    .where(tenantWhere(scope, imports.tenantId, eq(imports.id, id)));
}

export async function finishImport(
  scope: TenantDb,
  id: string,
  input: { status: 'done' | 'failed'; now: Date; error?: string },
): Promise<void> {
  await unwrap(scope)
    .update(imports)
    .set({
      status: input.status,
      finishedAt: input.now,
      ...(input.error
        ? {
            errors: sql`${imports.errors} || ${JSON.stringify([{ at: input.now.toISOString(), message: input.error.slice(0, 500) }])}::jsonb`,
          }
        : {}),
      updatedAt: input.now,
    })
    .where(tenantWhere(scope, imports.tenantId, eq(imports.id, id)));
}

/** Recounts the observations an import's messages produced (after each `rates.observe`). */
export async function refreshImportRates(scope: TenantDb, importId: string): Promise<void> {
  await unwrap(scope)
    .update(imports)
    .set({
      ratesObserved: sql`(select count(*)::int from ${rateObservations} o join ${messages} m on m.id = o.source_message_id and m.tenant_id = o.tenant_id where o.tenant_id = ${scope.tenantId} and m.import_id = ${importId})`,
    })
    .where(tenantWhere(scope, imports.tenantId, eq(imports.id, importId)));
}

/** History messages of an import (or of every import), for "Re-run extraction". */
export async function historyMessageIds(
  scope: TenantDb,
  input: { importId?: string | null; limit?: number },
): Promise<string[]> {
  const rows = await unwrap(scope)
    .select({ id: messages.id })
    .from(messages)
    .where(
      tenantWhere(
        scope,
        messages.tenantId,
        inArray(messages.source, ['history', 'upload']),
        input.importId ? eq(messages.importId, input.importId) : undefined,
        // Only emails that could hold prices are read again: sent mail and unsorted or rate mail.
        eq(messages.status, 'processed'),
        or(
          eq(messages.direction, 'outbound'),
          inArray(messages.classification, ['rate_reply', 'other', 'marketing', 'quote_sent']),
        ),
      ),
    )
    .orderBy(messages.receivedAt)
    .limit(input.limit ?? 5_000);
  return rows.map((r) => r.id);
}

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

/** "@Royal.ae" → "royal.ae"; null for anything that is not a domain. */
const domainOf = (d: string): string | null => {
  const v = d.trim().toLowerCase().replace(/^@/, '');
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v) ? v : null;
};

/**
 * The tenant's own addresses and domains, to tell sent from received in an export without folders: every
 * mailbox, user and forwarding sender address; the forwarding settings' allowed domains, a connected
 * mailbox's verified domains and the operator's company email domains (B229). Free-mail domains are left
 * to the caller to drop.
 */
export async function ownAddresses(scope: TenantDb): Promise<{ addresses: string[]; domains: string[] }> {
  const [boxes, people, conns] = await Promise.all([
    unwrap(scope)
      .select({ a: mailboxes.address })
      .from(mailboxes)
      .where(tenantWhere(scope, mailboxes.tenantId)),
    unwrap(scope).select({ a: users.email }).from(users).where(tenantWhere(scope, users.tenantId)),
    unwrap(scope)
      .select({ kind: connections.kind, config: connections.config })
      .from(connections)
      .where(
        tenantWhere(
          scope,
          connections.tenantId,
          inArray(connections.kind, ['forwarding', 'outlook', 'mail_import']),
        ),
      ),
  ]);
  const config = (c: (typeof conns)[number]) => c.config as Record<string, unknown>;
  const fromForwarding = conns
    .filter((c) => c.kind === 'forwarding')
    .flatMap((c) => strings(config(c).allowedSenderAddresses));
  const domains = conns.flatMap((c) =>
    strings(
      c.kind === 'forwarding'
        ? config(c).allowedSenderDomains
        : c.kind === 'outlook'
          ? config(c).verifiedDomains
          : config(c).companyDomains,
    ),
  );
  return {
    addresses: [
      ...new Set(
        [...boxes, ...people]
          .map((r) => r.a)
          .concat(fromForwarding)
          .map((a) => a.toLowerCase()),
      ),
    ],
    domains: [...new Set(domains.map(domainOf).filter((d): d is string => d !== null))],
  };
}

/** The operator's "company email domains" for imports (B229), kept on the `mail_import` connection. */
export async function companyDomains(scope: TenantDb): Promise<string[]> {
  const [row] = await unwrap(scope)
    .select({ config: connections.config })
    .from(connections)
    .where(tenantWhere(scope, connections.tenantId, eq(connections.kind, 'mail_import')))
    .limit(1);
  return strings((row?.config as Record<string, unknown> | undefined)?.companyDomains);
}

/**
 * Saves the company email domains (B229): lower case, without "@", free mail dropped (a Gmail domain would
 * make every Gmail sender one of the company's people). An empty list clears them.
 */
export async function setCompanyDomains(scope: TenantDb, domains: string[]): Promise<string[]> {
  const clean = [
    ...new Set(domains.map(domainOf).filter((d): d is string => d !== null && !isFreeMailDomain(d))),
  ].slice(0, 20);
  const id = await importConnection(scope);
  await unwrap(scope)
    .update(connections)
    .set({ config: sql`${connections.config} || ${JSON.stringify({ companyDomains: clean })}::jsonb` })
    .where(tenantWhere(scope, connections.tenantId, eq(connections.id, id)));
  return clean;
}

// ---------- Observations ----------

export interface NewObservation {
  kind: ObservationKind;
  mode: Mode;
  originCode: string | null;
  originText: string;
  destinationCode: string | null;
  destinationText: string;
  viaCode: string | null;
  unit: ObservationRow['unit'];
  priceMinor: number;
  currency: string;
  surcharges: RateSurcharge[];
  minChargeMinor: number | null;
  transitDays: number | null;
  validFrom: string | null;
  validTo: string | null;
  equipment: string | null;
  organizationId: string | null;
  carrierId: string | null;
  observedAt: Date;
  sourceMessageId: string;
  sourceFileId: string | null;
  sourceKind: ObservationRow['sourceKind'];
  evidence: ObservationEvidence;
  confidence: number;
  dedupeKey: string;
}

/** Stores observations; one already seen (same dedupe key) is kept as it was. Returns how many are new. */
export async function insertObservations(scope: TenantDb, rows: NewObservation[]): Promise<number> {
  if (rows.length === 0) return 0;
  const inserted = await unwrap(scope)
    .insert(rateObservations)
    .values(rows.map((r) => ({ ...r, tenantId: scope.tenantId })))
    .onConflictDoNothing({ target: [rateObservations.tenantId, rateObservations.dedupeKey] })
    .returning({ id: rateObservations.id });
  return inserted.length;
}

/** A past email the forwarder sent that is a priced quote (M14): `quote_sent`, never on live mail. */
export async function markQuoteSent(scope: TenantDb, messageId: string): Promise<void> {
  await unwrap(scope)
    .update(messages)
    .set({ classification: 'quote_sent' })
    .where(
      tenantWhere(
        scope,
        messages.tenantId,
        eq(messages.id, messageId),
        eq(messages.direction, 'outbound'),
        inArray(messages.source, ['history', 'upload']),
      ),
    );
}

/** "Re-run extraction": a message's unconfirmed observations go, so the new reading replaces them. */
export async function clearObservedFor(scope: TenantDb, messageId: string): Promise<void> {
  await unwrap(scope)
    .delete(rateObservations)
    .where(
      tenantWhere(
        scope,
        rateObservations.tenantId,
        eq(rateObservations.sourceMessageId, messageId),
        eq(rateObservations.status, 'observed'),
        // A price a pending draft was made from stays: the approver confirms that very price.
        sql`not exists (select 1 from ${approvals} a where a.tenant_id = ${rateObservations.tenantId} and a.status = 'pending' and a.payload->'rateMemory'->>'observationId' = ${rateObservations.id}::text)`,
      ),
    );
}

const party = alias(organizations, 'party');
const carrier = alias(organizations, 'carrier');

function observationSelect() {
  return {
    id: rateObservations.id,
    kind: rateObservations.kind,
    mode: rateObservations.mode,
    originCode: rateObservations.originCode,
    originText: rateObservations.originText,
    destinationCode: rateObservations.destinationCode,
    destinationText: rateObservations.destinationText,
    viaCode: rateObservations.viaCode,
    unit: rateObservations.unit,
    equipment: rateObservations.equipment,
    priceMinor: rateObservations.priceMinor,
    currency: rateObservations.currency,
    surcharges: rateObservations.surcharges,
    minChargeMinor: rateObservations.minChargeMinor,
    transitDays: rateObservations.transitDays,
    validFrom: rateObservations.validFrom,
    validTo: rateObservations.validTo,
    organizationId: rateObservations.organizationId,
    organizationName: party.name,
    carrierName: carrier.name,
    observedAt: rateObservations.observedAt,
    sourceMessageId: rateObservations.sourceMessageId,
    sourceFileId: rateObservations.sourceFileId,
    sourceSubject: messages.subject,
    sourceThreadId: messages.threadId,
    sourceTo: messages.to,
    sourceKind: rateObservations.sourceKind,
    confidence: rateObservations.confidence,
    status: rateObservations.status,
    evidence: rateObservations.evidence,
    confirmedRateId: rateObservations.confirmedRateId,
    confirmedAt: rateObservations.confirmedAt,
  };
}

export type ObservationListRow = ObservationRow & {
  /** The organization on file, before falling back to the name in the email (`organizationName`). */
  organizationOnFile: string | null;
  sourceThreadId: string | null;
  sourceTo: string[];
  sourceFileId: string | null;
  evidence: ObservationEvidence;
  confirmedRateId: string | null;
  confirmedAt: Date | null;
};

function baseQuery(scope: TenantDb, ...conditions: Array<SQL | undefined>) {
  return unwrap(scope)
    .select(observationSelect())
    .from(rateObservations)
    .innerJoin(
      messages,
      and(
        eq(messages.id, rateObservations.sourceMessageId),
        eq(messages.tenantId, rateObservations.tenantId),
      ),
    )
    .leftJoin(
      party,
      and(eq(party.id, rateObservations.organizationId), eq(party.tenantId, rateObservations.tenantId)),
    )
    .leftJoin(
      carrier,
      and(eq(carrier.id, rateObservations.carrierId), eq(carrier.tenantId, rateObservations.tenantId)),
    )
    .where(tenantWhere(scope, rateObservations.tenantId, ...conditions));
}

type Selected = Awaited<ReturnType<typeof baseQuery>>[number];

function toRow(r: Selected, timeZone: string): ObservationListRow {
  return {
    ...r,
    organizationOnFile: r.organizationName,
    organizationName: r.organizationName ?? r.evidence.partyName ?? null,
    surcharges: r.surcharges as ObservationRow['surcharges'],
    observedOn: localDateString(r.observedAt, timeZone),
  };
}

/**
 * Observations between any of the origins and destinations (location groups), not dismissed, seen since
 * `since`: the Pricing Officer's second source. Code then filters and ranks them (`laneObservations`).
 */
export async function observationsForLane(
  scope: TenantDb,
  input: {
    mode: Mode;
    origins: string[];
    destinations: string[];
    since: Date;
    /** A dry run as of a past day sees only what was seen before then (the 200-row cap counts from it). */
    before?: Date;
    timeZone: string;
  },
): Promise<ObservationListRow[]> {
  if (input.origins.length === 0 || input.destinations.length === 0) return [];
  const rows = await baseQuery(
    scope,
    eq(rateObservations.mode, input.mode),
    inArray(rateObservations.originCode, input.origins),
    inArray(rateObservations.destinationCode, input.destinations),
    inArray(rateObservations.status, ['observed', 'confirmed']),
    gte(rateObservations.observedAt, input.since),
    input.before ? lt(rateObservations.observedAt, input.before) : undefined,
  )
    .orderBy(desc(rateObservations.observedAt), rateObservations.id)
    .limit(200);
  return rows.map((r) => toRow(r, input.timeZone));
}

export async function getObservation(
  scope: TenantDb,
  id: string,
  timeZone: string,
): Promise<ObservationListRow | null> {
  const [row] = await baseQuery(scope, eq(rateObservations.id, id)).limit(1);
  return row ? toRow(row, timeZone) : null;
}

/** The Rates › Rate memory list: search by place, mode, partner or customer; newest first. */
export async function listObservations(
  scope: TenantDb,
  input: {
    search?: string | null;
    mode?: Mode | null;
    status?: ObservationStatus | null;
    kind?: ObservationKind | null;
    timeZone: string;
    limit?: number;
    offset?: number;
  },
): Promise<{ rows: ObservationListRow[]; total: number }> {
  const words = (input.search ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 5)
    .map((w) => `%${w.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
  const filters: Array<SQL | undefined> = [
    input.mode ? eq(rateObservations.mode, input.mode) : undefined,
    input.status ? eq(rateObservations.status, input.status) : undefined,
    input.kind ? eq(rateObservations.kind, input.kind) : undefined,
    ...words.map((w) =>
      or(
        ilike(rateObservations.originText, w),
        ilike(rateObservations.destinationText, w),
        ilike(rateObservations.originCode, w),
        ilike(rateObservations.destinationCode, w),
        ilike(party.name, w),
        ilike(carrier.name, w),
        sql`${rateObservations.evidence}->>'partyName' ilike ${w}`,
        ilike(rateObservations.mode, w),
        ilike(rateObservations.equipment, w),
      ),
    ),
  ];
  const [rows, [count]] = await Promise.all([
    baseQuery(scope, ...filters)
      .orderBy(desc(rateObservations.observedAt), rateObservations.id)
      .limit(input.limit ?? 50)
      .offset(input.offset ?? 0),
    unwrap(scope)
      .select({ n: sql<number>`count(*)::int` })
      .from(rateObservations)
      .leftJoin(
        party,
        and(eq(party.id, rateObservations.organizationId), eq(party.tenantId, rateObservations.tenantId)),
      )
      .leftJoin(
        carrier,
        and(eq(carrier.id, rateObservations.carrierId), eq(carrier.tenantId, rateObservations.tenantId)),
      )
      .where(tenantWhere(scope, rateObservations.tenantId, ...filters)),
  ]);
  return { rows: rows.map((r) => toRow(r, input.timeZone)), total: count?.n ?? 0 };
}

/** "Rate memory: 41 rates observed · 3 confirmed · last import 27 Oct". */
export async function memoryStats(
  scope: TenantDb,
): Promise<{ observed: number; confirmed: number; dismissed: number; lastImportAt: Date | null }> {
  const [[counts], [last]] = await Promise.all([
    unwrap(scope)
      .select({
        observed: sql<number>`count(*)::int`,
        confirmed: sql<number>`count(*) filter (where ${rateObservations.status} = 'confirmed')::int`,
        dismissed: sql<number>`count(*) filter (where ${rateObservations.status} = 'dismissed')::int`,
      })
      .from(rateObservations)
      .where(tenantWhere(scope, rateObservations.tenantId)),
    unwrap(scope)
      .select({ at: sql<Date | null>`max(coalesce(${imports.finishedAt}, ${imports.startedAt}))` })
      .from(imports)
      .where(tenantWhere(scope, imports.tenantId)),
  ]);
  return {
    observed: counts?.observed ?? 0,
    confirmed: counts?.confirmed ?? 0,
    dismissed: counts?.dismissed ?? 0,
    lastImportAt: last?.at ? new Date(last.at) : null,
  };
}

const SYSTEM_SHEET_NAME = 'Rate memory (confirmed)';

/** The tenant's "Rate memory (confirmed)" sheet for a mode, created the first time a price is confirmed. */
async function memorySheet(tx: TenantDb, mode: Mode, currency: string): Promise<string> {
  const key = `rate_memory:${mode}`;
  const [existing] = await unwrap(tx)
    .select({ id: rateSheets.id })
    .from(rateSheets)
    .where(tenantWhere(tx, rateSheets.tenantId, eq(rateSheets.systemKey, key)))
    .limit(1);
  if (existing) return existing.id;
  const [row] = await unwrap(tx)
    .insert(rateSheets)
    .values({
      tenantId: tx.tenantId,
      name: SYSTEM_SHEET_NAME,
      mode,
      currency,
      status: 'active',
      systemKey: key,
    })
    .onConflictDoNothing()
    .returning({ id: rateSheets.id });
  if (row) return row.id;
  // Another confirmation created it at the same moment.
  const [again] = await unwrap(tx)
    .select({ id: rateSheets.id })
    .from(rateSheets)
    .where(tenantWhere(tx, rateSheets.tenantId, eq(rateSheets.systemKey, key)))
    .limit(1);
  return again!.id;
}

export type ConfirmResult =
  | { ok: true; rateId: string; alreadyConfirmed: boolean }
  | { ok: false; reason: 'not_found' | 'dismissed' | 'no_lane' | 'sold' };

/**
 * A person confirms an observed price: it becomes a `rates` row on the system sheet for its mode, with the
 * observation's validity (from the day it was seen to `validTo`, or to the end of its usable age), and the
 * observation is `confirmed`. Confirming twice returns the same rate.
 */
export async function confirmObservation(
  scope: TenantDb,
  input: { id: string; userId: string | null; now: Date; validFrom: string; validTo: string },
): Promise<ConfirmResult> {
  return inTransaction(scope, async (tx) => {
    const [o] = await unwrap(tx)
      .select()
      .from(rateObservations)
      .where(tenantWhere(tx, rateObservations.tenantId, eq(rateObservations.id, input.id)))
      .for('update')
      .limit(1);
    if (!o) return { ok: false, reason: 'not_found' };
    if (o.status === 'confirmed' && o.confirmedRateId)
      return { ok: true, rateId: o.confirmedRateId, alreadyConfirmed: true };
    if (o.status === 'dismissed') return { ok: false, reason: 'dismissed' };
    // A sold price carries the forwarder's margin: as a cost it would be marked up again (B202).
    if (o.kind === 'sold') return { ok: false, reason: 'sold' };
    if (!o.originCode || !o.destinationCode) return { ok: false, reason: 'no_lane' };
    const sheetId = await memorySheet(tx, o.mode, o.currency);
    const [rate] = await unwrap(tx)
      .insert(rates)
      .values({
        tenantId: tx.tenantId,
        rateSheetId: sheetId,
        mode: o.mode,
        originCode: o.originCode,
        destinationCode: o.destinationCode,
        viaCode: o.viaCode,
        carrierId: o.carrierId ?? o.organizationId,
        service: o.viaCode ? 'transshipment' : 'direct',
        transitDays: o.transitDays,
        unit: o.unit,
        breaks: [{ minQty: 0, priceMinor: o.priceMinor }],
        minChargeMinor: o.minChargeMinor,
        currency: o.currency,
        surcharges: o.surcharges,
        validFrom: input.validFrom,
        validTo: input.validTo,
        notes: 'Confirmed from rate memory (a partner rate)',
      })
      .returning({ id: rates.id });
    await unwrap(tx)
      .update(rateObservations)
      .set({
        status: 'confirmed',
        confirmedBy: input.userId,
        confirmedAt: input.now,
        confirmedRateId: rate!.id,
      })
      .where(tenantWhere(tx, rateObservations.tenantId, eq(rateObservations.id, o.id)));
    await unwrap(tx)
      .update(rateSheets)
      .set({ rowCount: sql`${rateSheets.rowCount} + 1` })
      .where(tenantWhere(tx, rateSheets.tenantId, eq(rateSheets.id, sheetId)));
    return { ok: true, rateId: rate!.id, alreadyConfirmed: false };
  });
}

/**
 * A remembered price confirmed (the Rate memory tab, or a memory-priced quote approved with "I confirm
 * this rate"): the observation is confirmed with its own
 * validity, or from the day it was seen until it is too old to use when it stated none.
 */
export async function confirmRemembered(
  tx: TenantDb,
  observationId: string,
  input: { userId: string | null; now: Date; timeZone: string; maxAgeDays: number },
): Promise<ConfirmResult> {
  const o = await getObservation(tx, observationId, input.timeZone);
  if (!o) return { ok: false, reason: 'not_found' };
  return confirmObservation(tx, {
    id: o.id,
    userId: input.userId,
    now: input.now,
    validFrom: o.validFrom ?? o.observedOn,
    validTo: o.validTo ?? addDays(o.observedOn, input.maxAgeDays),
  });
}

/** "Dismiss" (or a rejected quote with "wrong rate"): never used again; a confirmed one keeps its rate. */
export async function dismissObservation(scope: TenantDb, id: string): Promise<boolean> {
  const rows = await unwrap(scope)
    .update(rateObservations)
    .set({ status: 'dismissed' })
    .where(
      tenantWhere(
        scope,
        rateObservations.tenantId,
        eq(rateObservations.id, id),
        eq(rateObservations.status, 'observed'),
      ),
    )
    .returning({ id: rateObservations.id });
  return rows.length > 0;
}

/** Messages already read for rate memory (an observation exists, or the message is marked done). */
export async function observedMessageIds(scope: TenantDb, messageIds: string[]): Promise<Set<string>> {
  if (messageIds.length === 0) return new Set();
  const rows = await unwrap(scope)
    .selectDistinct({ id: rateObservations.sourceMessageId })
    .from(rateObservations)
    .where(
      tenantWhere(scope, rateObservations.tenantId, inArray(rateObservations.sourceMessageId, messageIds)),
    )
    .limit(messageIds.length);
  return new Set(rows.map((r) => r.id));
}

// ---------- Shadow run ----------

/** The past quote requests (history or upload, inbound, classified `quote_request`), oldest first. */
export async function historyQuoteRequests(scope: TenantDb, input: { importId?: string | null } = {}) {
  return unwrap(scope)
    .select({
      id: messages.id,
      receivedAt: messages.receivedAt,
      createdAt: messages.createdAt,
      threadId: messages.threadId,
      fromName: messages.fromName,
      fromAddress: messages.fromAddress,
      organizationName: party.name,
    })
    .from(messages)
    .leftJoin(party, and(eq(party.id, messages.organizationId), eq(party.tenantId, messages.tenantId)))
    .where(
      tenantWhere(
        scope,
        messages.tenantId,
        inArray(messages.source, ['history', 'upload']),
        eq(messages.direction, 'inbound'),
        eq(messages.classification, 'quote_request'),
        eq(messages.status, 'processed'),
        input.importId ? eq(messages.importId, input.importId) : undefined,
      ),
    )
    .orderBy(messages.receivedAt, messages.id)
    .limit(5_000);
}

/**
 * The forwarder's own quotes for a request: every sold price in the sent emails of the same thread after
 * it, first reply first (cheapest first within an email). One reply can quote several lanes, so the caller
 * picks the one for the lane asked (core `sentForLane`).
 */
export async function soldInThread(
  scope: TenantDb,
  input: {
    threadId: string | null;
    after: Date;
    timeZone: string;
    /** 06 §8.3 "accepted": a price read with less confidence is not what they sent. */
    minConfidence?: number;
  },
): Promise<Array<ObservationListRow & { sentAt: Date }>> {
  if (!input.threadId) return [];
  const rows = await baseQuery(
    scope,
    eq(messages.threadId, input.threadId),
    eq(messages.direction, 'outbound'),
    eq(rateObservations.kind, 'sold'),
    gte(messages.receivedAt, input.after),
    // A price the operator dismissed as wrong is not their quote either.
    inArray(rateObservations.status, ['observed', 'confirmed']),
    input.minConfidence !== undefined ? gte(rateObservations.confidence, input.minConfidence) : undefined,
  )
    .orderBy(messages.receivedAt, rateObservations.priceMinor)
    .limit(50);
  return rows.map((r) => ({ ...toRow(r, input.timeZone), sentAt: r.observedAt }));
}

/** The tenant's shadow-run reports (generated PDFs), newest first. */
export async function shadowReports(scope: TenantDb, limit = 5) {
  return unwrap(scope)
    .select({
      id: files.id,
      filename: files.filename,
      createdAt: files.createdAt,
      sizeBytes: files.sizeBytes,
    })
    .from(files)
    .where(
      tenantWhere(
        scope,
        files.tenantId,
        eq(files.source, 'generated'),
        sql`${files.storageKey} like ${`generated/${scope.tenantId}/shadow/%`}`,
      ),
    )
    .orderBy(desc(files.createdAt))
    .limit(limit);
}

/** The company's latest shadow run as the queue holds it: waiting or running, failed, or finished. */
export type ShadowRunState =
  | { state: 'queued'; since: Date }
  /** `lastActivityAt`: its latest AI call, else when it started; a run silent for long has stopped. */
  | { state: 'running'; since: Date; lastActivityAt: Date }
  | { state: 'failed'; at: Date; message: string | null }
  | null;

/**
 * Read from pg-boss itself, so a retry, an expiry or a crash shows as it is. Null when the company never ran
 * one, its latest finished, or the queue does not exist yet (a fresh database).
 */
export async function shadowRunState(scope: TenantDb): Promise<ShadowRunState> {
  // cross-tenant: whether the queue's table exists at all (no tenant data).
  const queue = await unwrap(scope).execute<{ exists: boolean }>(
    sql`select to_regclass('pgboss.job') is not null as exists`,
  );
  if (!queue.rows[0]?.exists) return null;
  const result = await unwrap(scope).execute<{
    state: string;
    created_on: string;
    started_on: string | null;
    completed_on: string | null;
    output: unknown;
    last_call: string | null;
  }>(
    sql`select j.state::text as state, j.created_on, j.started_on, j.completed_on, j.output,
        (select max(c.created_at) from ai_calls c
          where c.tenant_id = ${scope.tenantId} and c.trace_id = j.data->>'traceId') as last_call
      from pgboss.job j
      where j.name = 'shadow.run' and j.data->>'tenantId' = ${scope.tenantId}
      order by j.created_on desc limit 1`,
  );
  const row = result.rows[0];
  if (!row) return null;
  if (row.state === 'created' || row.state === 'retry')
    return { state: 'queued', since: new Date(row.created_on) };
  if (row.state === 'active') {
    const since = new Date(row.started_on ?? row.created_on);
    const last = row.last_call ? new Date(row.last_call) : null;
    return { state: 'running', since, lastActivityAt: last && last > since ? last : since };
  }
  if (row.state === 'failed') {
    const output = row.output as { message?: unknown } | null;
    return {
      state: 'failed',
      at: new Date(row.completed_on ?? row.created_on),
      message: typeof output?.message === 'string' ? output.message.slice(0, 200) : null,
    };
  }
  return null;
}
