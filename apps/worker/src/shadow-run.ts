import { createHash, randomUUID } from 'node:crypto';
import type { AiRuntime } from '@marsa/ai';
import type { Clock } from '@marsa/core/clock';
import { shortDay, type ObservationRow } from '@marsa/core/rate-memory';
import {
  firstRequestPerThread,
  learnedMarginRules,
  learnedMargins,
  rateBook,
  shadowCurrency,
  shadowLaneKey,
  sentForLane,
  shadowRows,
  shadowSummary,
  type ShadowObservation,
  type ShadowRequest,
} from '@marsa/core/shadow';
import { aiThresholds } from '@marsa/core/thresholds';
import { localDateString } from '@marsa/core/time';
import { newTraceId } from '@marsa/core/trace';
import { dryRunQuote, shadowReportPdf } from '@marsa/crew';
import {
  filesRepo,
  forTenant,
  rateMemoryRepo,
  systemContext,
  tenantsRepo,
  type Db,
  type TenantDb,
} from '@marsa/db';
import type { FileStorage, Notifier } from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';
import { runWithContext } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { messageReceivedJob } from './jobs/message-received';
import { HISTORY_IMPORT_JOB, historyImportJob, OBSERVE_JOB, ratesObserveJob } from './jobs/rate-memory';

// The shadow run (M14 §5, the sales tool): a forwarder's export is imported as `upload` history, read for
// rate memory, and every past quote request is priced in a dry run, as Marsa would have on the day it
// arrived. One PDF comes out: their rate book, what Marsa would have quoted next to what they sent, and a
// plain summary. Runs in-process on the worker's own handlers (the CLI and the /ops job); nothing is sent,
// and the dry runs write nothing but their ai_calls.

export interface ShadowDeps {
  db: Db;
  ai: AiRuntime;
  storage: FileStorage;
  clock: Clock;
  log: Logger;
  /** AI calls at once (the AI is the slow part): AI_MAX_CONCURRENCY. */
  concurrency?: number;
}

const MODE: Record<string, string> = { air: 'Air', sea_fcl: 'Sea FCL', sea_lcl: 'Sea LCL', road: 'Road' };
const noNotices: Notifier = { notify: async () => ({ emailed: [], notified: [] }) };

/** The import's queue, run in this process: the same handlers as the worker, up to `concurrency` at once. */
async function drain(deps: ShadowDeps, first: { name: JobName; data: Record<string, unknown> }) {
  const pending: Array<{ name: JobName; data: Record<string, unknown> }> = [first];
  const send = async (name: JobName, data: Record<string, unknown>) => {
    pending.push({ name, data });
  };
  const jobDeps = { db: deps.db, ai: deps.ai, storage: deps.storage, clock: deps.clock, log: deps.log, send };
  const handlers: Partial<Record<JobName, (job: Job<unknown>) => Promise<void>>> = {
    [HISTORY_IMPORT_JOB]: historyImportJob(jobDeps),
    [OBSERVE_JOB]: ratesObserveJob(jobDeps),
    'message.received': messageReceivedJob({
      db: deps.db,
      ai: deps.ai,
      notifier: noNotices,
      clock: deps.clock,
      log: deps.log,
      retryLimit: 3,
      send: (name, payload, parent) =>
        send(name, { ...payload, tenantId: parent.tenantId, traceId: parent.traceId }),
    }),
  };
  const width = Math.max(1, deps.concurrency ?? 4);
  while (pending.length > 0) {
    const name = pending[0]!.name;
    const batch: typeof pending = [];
    while (batch.length < width && pending[0]?.name === name) batch.push(pending.shift()!);
    await Promise.all(
      batch.map(async (j) => {
        const handler = handlers[j.name];
        // Past mail may queue nothing else; were it to, it would be dropped here, never run.
        if (!handler) {
          deps.log.warn({ event: 'shadow.dropped_job', job: j.name });
          return;
        }
        await handler({ id: randomUUID(), data: j.data, retryCount: 0 } as unknown as Job<unknown>);
      }),
    );
  }
}

/** An export imported and read for rate memory, in this process (the CLI). */
export async function importExport(
  deps: ShadowDeps,
  scope: TenantDb,
  input: { bytes: Uint8Array; filename: string; days: number },
): Promise<string> {
  const storageKey = `tenants/${scope.tenantId}/imports/${randomUUID()}-${input.filename.replace(/[^A-Za-z0-9._-]+/g, '-')}`;
  await deps.storage.put(storageKey, input.bytes, 'application/octet-stream');
  const fileId = await filesRepo.createUpload(scope, {
    storageKey,
    filename: input.filename,
    mimeType: input.filename.endsWith('.mbox') ? 'application/mbox' : 'application/zip',
    sizeBytes: input.bytes.byteLength,
    sha256: createHash('sha256').update(input.bytes).digest('hex'),
  });
  const imp = await rateMemoryRepo.createImport(scope, {
    source: 'upload',
    connectionId: await rateMemoryRepo.importConnection(scope),
    fileId,
    filename: input.filename,
    days: input.days,
    now: deps.clock.now(),
  });
  await drain(deps, {
    name: HISTORY_IMPORT_JOB,
    data: { tenantId: scope.tenantId, traceId: scope.ctx.traceId, importId: imp.id },
  });
  return imp.id;
}

export interface ShadowResult {
  pdf: Uint8Array;
  summary: ReturnType<typeof shadowSummary>;
  rows: ReturnType<typeof shadowRows>;
  observations: ObservationRow[];
  requests: ShadowRequest[];
}

/** Every past quote request priced in a dry run, then the report. */
export async function shadowReport(
  deps: ShadowDeps,
  scope: TenantDb,
  input: {
    importId?: string | null;
    /** pg-boss aborts it when the job expires (4 hours): the run stops instead of holding the queue. */
    signal?: AbortSignal;
  },
): Promise<ShadowResult> {
  const [tenant, rules] = await Promise.all([tenantsRepo.getTenant(scope), tenantsRepo.getRules(scope)]);
  const tz = tenant.timezone;
  const fx = rules.invoices.fx;
  const { rows: observations } = await rateMemoryRepo.listObservations(scope, { timeZone: tz, limit: 5_000 });
  // As live pricing: a price the operator dismissed, or read with less than "accepted" confidence, is
  // neither a margin, a currency habit nor what they sent.
  const accepted = aiThresholds((tenant.aiConfig as Record<string, unknown>).thresholds).accepted;
  const live = observations.filter((o) => o.status !== 'dismissed' && o.confidence >= accepted);
  const asked = firstRequestPerThread(
    await rateMemoryRepo.historyQuoteRequests(scope, { importId: input.importId ?? null }),
  );
  // The report's fonts are Latin: a name without Latin letters is shown by its address.
  const latin = (name: string | null) => (name && /[A-Za-z]/.test(name) ? name : null);
  const customerOf = (m: (typeof asked)[number]) =>
    latin(m.organizationName) ?? latin(m.fromName) ?? m.fromAddress ?? 'Unknown';
  // A sold price is named like the request it answered, not by the name its email greeted.
  const threadCustomer = new Map(
    asked.flatMap((m) => (m.threadId ? [[m.threadId, customerOf(m)] as const] : [])),
  );
  const shadowObs: ShadowObservation[] = live.map((o) => ({
    ...o,
    party:
      o.kind === 'sold'
        ? (o.organizationOnFile ??
          (o.sourceThreadId ? threadCustomer.get(o.sourceThreadId) : undefined) ??
          o.sourceTo[0] ??
          o.evidence.partyName ??
          null)
        : (o.organizationOnFile ?? o.carrierName ?? o.evidence.partyName ?? null),
  }));
  const requests: ShadowRequest[] = [];
  const width = Math.max(1, deps.concurrency ?? 4);
  // Margins as of a day are the same for every request that day: learned once per day.
  const marginsByDay = new Map<string, ReturnType<typeof learnedMargins>>();
  const marginsOn = (day: string) => {
    if (!marginsByDay.has(day)) marginsByDay.set(day, learnedMargins(shadowObs, fx, day));
    return marginsByDay.get(day)!;
  };
  for (let i = 0; i < asked.length; i += width) {
    if (input.signal?.aborted)
      throw new Error(
        `The shadow run was stopped at its time limit after ${i} of ${asked.length} requests. Import fewer weeks and run it again`,
      );
    const batch = await Promise.all(
      asked.slice(i, i + width).map(async (m) => {
        const at = m.receivedAt ?? m.createdAt;
        const day = localDateString(at, tz);
        const sold = await rateMemoryRepo.soldInThread(scope, {
          threadId: m.threadId,
          after: at,
          timeZone: tz,
          minConfidence: accepted,
        });
        // What Marsa knew on the day: margins learned from quotes sold before it, never from this answer.
        const margins = marginsOn(day);
        const started = Date.now();
        // One request the AI cannot answer (an outage longer than callAi's retries) is reported as not
        // priced, with the reason; it never throws away the hours of the rest of the run.
        const result = await dryRunQuote(
          { scope, ai: deps.ai, rules, timeZone: tz, storage: deps.storage },
          {
            messageId: m.id,
            marginRules: learnedMarginRules(margins),
            currencyFor: (lane) =>
              shadowCurrency(shadowObs, {
                lane,
                before: day,
                sentCurrency: sentForLane(sold, lane)?.currency ?? null,
                fallback: '',
              }) || null,
          },
        ).catch((error: unknown): Awaited<ReturnType<typeof dryRunQuote>> => {
          deps.log.warn({ event: 'shadow.request_failed', messageId: m.id, err: error });
          return {
            kind: 'hand_to_person' as const,
            reason: 'Not read: the AI service did not answer in time. Run the shadow run again to include it',
            lane: null,
          };
        });
        const draftMs = Date.now() - started;
        if (!('lane' in result)) return null;
        const lane =
          result.lane && result.lane.originCode && result.lane.destinationCode ? result.lane : null;
        // Their answer for this lane, not another lane the same reply priced.
        const sent = sentForLane(sold, lane);
        const request: ShadowRequest = {
          messageId: m.id,
          receivedAt: at,
          customer: customerOf(m),
          lane,
          laneText: lane
            ? `${MODE[lane.mode] ?? lane.mode} ${lane.originCode.slice(2)} → ${lane.destinationCode.slice(2)}`
            : 'Lane not clear',
          outcome: result.kind,
          marsa:
            result.kind === 'priced'
              ? {
                  totalMinor: result.recommended.totalMinor,
                  currency: result.recommended.currency,
                  fromMemory: result.source === 'rate_memory',
                  marginPercent:
                    result.recommended.costMinor > 0
                      ? (result.recommended.marginMinor / result.recommended.costMinor) * 100
                      : 0,
                  marginLearned: margins.has(shadowLaneKey(result.lane)),
                }
              : null,
          quantity:
            result.kind === 'priced' || result.kind === 'no_rate'
              ? result.quantity
              : result.kind === 'hand_to_person'
                ? (result.quantity ?? null)
                : null,
          sent: sent
            ? {
                priceMinor: sent.priceMinor,
                currency: sent.currency,
                unit: sent.unit,
                equipment: sent.equipment,
                sentAt: sent.sentAt,
                surcharges: sent.surcharges,
              }
            : null,
          note:
            result.kind === 'hand_to_person'
              ? result.reason
              : result.kind === 'ask_customer'
                ? `Asked the customer for: ${result.missing.map((f) => f.field).join(', ')}`
                : result.kind === 'no_rate'
                  ? result.note
                  : null,
          draftMs,
        };
        return request;
      }),
    );
    requests.push(...batch.filter((r): r is ShadowRequest => r !== null));
  }
  const rows = shadowRows(requests, fx, tz);
  const margins = learnedMargins(shadowObs, fx);
  const summary = shadowSummary(requests, shadowObs, rows, {
    margins,
    defaultMarginPercent: rules.pricing.defaultMarkupPercent,
    fx,
  });
  const days = [
    ...asked.map((m) => localDateString(m.receivedAt ?? m.createdAt, tz)),
    ...live.map((o) => o.observedOn),
  ].sort();
  const pdf = await shadowReportPdf({
    company: tenant.name,
    periodText: days.length
      ? `${shortDay(days[0]!)} to ${shortDay(days.at(-1)!)} ${days.at(-1)!.slice(0, 4)}`
      : 'no emails',
    generatedText: `Prepared ${shortDay(localDateString(deps.clock.now(), tz))} by Marsa`,
    summary,
    book: rateBook(shadowObs, margins),
    rows,
  });
  return { pdf, summary, rows, observations: live, requests };
}

/** A tenant scope for the shadow run, in its own trace. */
export function shadowScope(db: Db, tenantId: string): TenantDb {
  return forTenant(db, systemContext(tenantId, newTraceId(), 'pricing_officer'));
}

/** Runs `fn` inside a job context, as the queue and the AI calls expect. */
export function inShadowContext<T>(tenantId: string, traceId: string, fn: () => Promise<T>): Promise<T> {
  return runWithContext({ traceId, tenantId }, fn);
}
