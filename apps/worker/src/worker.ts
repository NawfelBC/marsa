import { ADVISORY_DRAFT_JOB, ADVISORY_READ_JOB, advisoryDraftJob, advisoryReadJob } from './jobs/advisories';
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import type { Server } from 'node:http';
import { systemClock, type Clock } from '@marsa/core/clock';
import { debugLoggingActive } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import {
  asSystem,
  connect,
  crewSystemRepo,
  forTenant,
  heartbeatsTableExists,
  recordHeartbeat,
  systemContext,
  tenantsRepo,
  type CrewHold,
  type Db,
} from '@marsa/db';
import type { Logger } from '@marsa/observability';
import { PgBoss } from 'pg-boss';
import { isHealthy, startHealthServer, type HealthState } from './health';
import type { Env } from '@marsa/core/env';
import { opsThresholds, type DeepPartial, type OpsThresholds } from '@marsa/core/ops/alerts';
import { createAiRuntime } from '@marsa/ai';
import {
  createNotifier,
  createStorage,
  graphTokenProvider,
  type ForwardingMailbox,
} from '@marsa/integrations';
import { JOBS, queueCreatePolicy, queuePolicy, type JobDefinition, type JobName } from '@marsa/jobs';
import type { Job } from 'pg-boss';
import { wrapHandler, type JobPayload, type RunnerDeps } from './job-runner';
import { ALERTS_JOB, alertsCheckJob } from './jobs/alerts-check';
import { approvalExecuteJob, EXECUTE_JOB } from './jobs/approval-execute';
import { EVAL_JOB, evalRunJob } from './jobs/eval-run';
import { crewAttention } from './jobs/crew-attention';
import {
  approvalsExpireJob,
  approvalsRecoverJob,
  approvalsReprioritiseJob,
  EXPIRE_JOB,
  RECOVER_JOB,
  REPRIORITISE_JOB,
} from './jobs/approvals-housekeeping';
import { RETENTION_JOB, retentionPurgeJob } from './jobs/retention';
import { WHATSAPP_INBOUND_JOB, whatsappInboundJob } from './jobs/whatsapp-inbound';
import { HEARTBEAT_JOB, heartbeatJob } from './jobs/heartbeat';
import { FORWARDING_JOB, forwardingSyncJob } from './jobs/forwarding-sync';
import {
  BATCH_JOB,
  batchSummaryJob,
  mailSyncJob,
  messagesRecoverJob,
  RECOVER_MESSAGES_JOB,
  RENEW_JOB,
  subscriptionsRenewJob,
  SYNC_JOB,
} from './jobs/mail-sync';
import { CHECK_JOB, checkDocumentsJob, documentExtractJob, EXTRACT_JOB } from './jobs/documents';
import {
  BATCH_JOB as INVOICE_BATCH_JOB,
  batchReadyJob,
  INVOICE_JOB,
  invoiceProcessJob,
  ASK_SUPPLIER_JOB,
  askSupplierJob,
} from './jobs/invoices';
import { MESSAGE_JOB, messageReceivedJob } from './jobs/message-received';
import {
  BACKFILL_JOB,
  HISTORY_IMPORT_JOB,
  historyImportJob,
  mailBackfillJob,
  OBSERVE_JOB,
  ratesObserveJob,
  ratesReextractJob,
  REEXTRACT_JOB,
  SHADOW_JOB,
  shadowRunJob,
} from './jobs/rate-memory';
import { REQUIREMENTS_JOB, requirementsScanJob } from './jobs/requirements';
import { FREE_TIME_JOB, freeTimeScanJob, TRACKING_READ_JOB, trackingReadJob } from './jobs/tracking';
import { EMAILED_SHEET_JOB, emailedSheetJob } from './jobs/emailed-sheet';
import { REPORTS_JOB, reportsJob } from './jobs/reports';
import { PRICE_JOB, priceQuoteJob, REDRAFT_JOB, redraftForRuleJob } from './jobs/quotes';
import {
  RATES_DEADLINE_JOB,
  RATES_REPLY_JOB,
  RATES_USE_OFFER_JOB,
  RATES_ADD_SUPPLIER_JOB,
  RATES_CHANGE_CONTACT_JOB,
  RATES_REPLAN_JOB,
  ratesUseOfferJob,
  ratesAddSupplierJob,
  ratesChangeContactJob,
  ratesReplanJob,
  RATES_REQUEST_JOB,
  ratesDeadlineJob,
  ratesReplyJob,
  ratesRequestJob,
} from './jobs/rates';
import { CONCIERGE_JOB, conciergeReplyJob } from './jobs/concierge';
import {
  DEMO_DELIVER_REPLY_JOB,
  DEMO_REPLIES_JOB,
  demoDeliverReplyJob,
  demoSupplierRepliesJob,
} from './jobs/demo-replies';
import { MARGIN_SCAN_JOB, marginScanJob } from './jobs/cost';
import { AR_REPLY_JOB, AR_SCAN_JOB, arReplyJob, arScanJob } from './jobs/credit';
import { KNOWLEDGE_INGEST_JOB, knowledgeIngestJob } from './jobs/knowledge';
import { MEMORY_PATTERNS_JOB, memoryPatternsJob } from './jobs/memory';
import { TENDER_PARSE_JOB, TENDER_PRICE_JOB, tenderParseJob, tenderPriceJob } from './jobs/tender';
import {
  DORMANT_SCAN_JOB,
  dormantScanJob,
  FOLLOWUP_SCAN_JOB,
  followupScanJob,
  QUOTE_REPLY_JOB,
  quoteReplyJob,
} from './jobs/sales';
import { BRIEF_JOB, briefJob, OWNER_REPLY_JOB, ownerReplyJob } from './jobs/brief';

export interface WorkerOptions {
  databaseUrl: string;
  log: Logger;
  version: string;
  /** 0 disables the HTTP health server (tests). */
  healthPort: number;
  clock?: Clock;
  /** Interval of the direct heartbeat row update (default 30 s). */
  heartbeatIntervalMs?: number;
  /** Queue polling interval in seconds (default 2). */
  pollingIntervalSeconds?: number;
  /**
   * The full environment: enables the jobs that send (approval executor, operator alerts). Absent in
   * tests that only need the queue.
   */
  env?: Env;
  /**
   * The shared forwarding mailbox (B102) in place of the IMAP server: `pnpm demo:inbox-check` and the
   * coverage run drop emails into an in-memory mailbox and let the real worker read them.
   */
  forwardingMailbox?: () => ForwardingMailbox;
}

export interface Worker {
  instanceId: string;
  healthy(): boolean;
  boss: PgBoss;
  db: Db;
  start(): Promise<void>;
  stop(): Promise<void>;
}

export function createWorker(options: WorkerOptions): Worker {
  const clock = options.clock ?? systemClock;
  const instanceId = `${hostname()}-${process.pid}-${randomUUID().slice(0, 8)}`;
  const startedAt = clock.now();
  const db = connect(options.databaseUrl, { max: 5, applicationName: 'marsa-worker' });
  const system = () => asSystem(db);
  // Small pools: a B1ms server allows about 35 app connections in all (docs/DEPLOY.md): the worker
  // takes 5 + 4, each web replica 5 + 2.
  const boss = new PgBoss({
    connectionString: options.databaseUrl,
    application_name: 'marsa-worker-queue',
    max: 4,
  });
  const log = options.log;
  const state: HealthState = { instanceId, version: options.version, queueStarted: false, lastBeatAt: null };
  let interval: NodeJS.Timeout | undefined;
  let health: Server | undefined;

  boss.on('error', (err: unknown) => log.error({ event: 'queue.error', err }));
  const beatIntervalMs = options.heartbeatIntervalMs ?? 30_000;
  const healthy = () => isHealthy(state, clock.now(), beatIntervalMs * 2 + 5_000);

  const beat = async () => {
    const at = clock.now();
    try {
      await recordHeartbeat(system(), { instanceId, startedAt, version: options.version, at });
      state.lastBeatAt = at;
    } catch (err) {
      log.warn({ event: 'worker.heartbeat.failed', err });
    }
  };

  return {
    instanceId,
    healthy,
    boss,
    db,
    async start() {
      if (!(await heartbeatsTableExists(system()))) {
        throw new Error('The database schema is missing: run `pnpm db:migrate` before starting the worker.');
      }
      await boss.start();
      // Paused demo crews (09 §3.4) and companies scheduled for deletion (B225), looked up at most every
      // 3 s per tenant.
      const pausedCache = new Map<string, { paused: CrewHold | null; at: number }>();
      // Tenants the operator is debugging (07 §2.2), looked up at most once a minute.
      const debugCache = new Map<string, { on: boolean; at: number }>();
      const runner: RunnerDeps = {
        log,
        system,
        hold: {
          paused: async (tenantId) => {
            const hit = pausedCache.get(tenantId);
            if (hit && Date.now() - hit.at < 3_000) return hit.paused;
            const paused = await crewSystemRepo.crewHold(system(), tenantId).catch(() => null);
            pausedCache.set(tenantId, { paused, at: Date.now() });
            return paused;
          },
          defer: async (name, data, jobId, reason) => {
            // A key of its own: a queue that keeps one job per key (a shipment's cross-check) must not
            // drop a second held job as a duplicate of the first. A company waiting 7 days for its
            // deletion is looked at every 10 minutes, not every 10 seconds.
            const id = await boss.send(name, data as object, {
              startAfter: reason === 'deletion_scheduled' ? 600 : 10,
              singletonKey: `held:${jobId}`,
            });
            if (!id) log.warn({ event: 'job.hold_resend_refused', job: name, jobId });
          },
        },
        debugging: async (tenantId) => {
          const hit = debugCache.get(tenantId);
          if (hit && Date.now() - hit.at < 60_000) return hit.on;
          const scope = forTenant(db, systemContext(tenantId, newTraceId()));
          const on = debugLoggingActive(await tenantsRepo.getRules(scope), clock.now());
          debugCache.set(tenantId, { on, at: Date.now() });
          return on;
        },
      };
      const handlers: Partial<Record<JobName, (jobs: Job<JobPayload>[]) => Promise<void>>> = {
        [HEARTBEAT_JOB]: wrapHandler(
          HEARTBEAT_JOB,
          runner,
          { retryLimit: JOBS[HEARTBEAT_JOB].retryLimit, recordSuccess: false },
          heartbeatJob({ system, clock, instanceId, startedAt, version: options.version }),
        ),
      };
      if (options.env) {
        const env = options.env;
        const notifier = createNotifier({ db, env, log });
        runner.attention = crewAttention({ db, notifier, clock, log });
        handlers[ALERTS_JOB] = wrapHandler(
          ALERTS_JOB,
          runner,
          { retryLimit: JOBS[ALERTS_JOB].retryLimit },
          alertsCheckJob({
            system,
            clock,
            log,
            notifier,
            thresholds: opsThresholds(env.OPS_THRESHOLDS_JSON as DeepPartial<OpsThresholds> | undefined),
            appUrl: env.APP_URL,
          }),
        );
        const housekeeping = { db, system, clock, log, appNow: env.APP_NOW };
        handlers[RETENTION_JOB] = wrapHandler(
          RETENTION_JOB,
          runner,
          { retryLimit: JOBS[RETENTION_JOB].retryLimit },
          retentionPurgeJob({
            system,
            storage: createStorage(env),
            clock,
            log,
            maxDays: env.AI_CALLS_RETENTION_DAYS,
          }),
        );
        handlers[EXPIRE_JOB] = wrapHandler(
          EXPIRE_JOB,
          runner,
          { retryLimit: JOBS[EXPIRE_JOB].retryLimit },
          approvalsExpireJob({ ...housekeeping, notifier }),
        );
        handlers[EVAL_JOB] = wrapHandler(
          EVAL_JOB,
          runner,
          { retryLimit: JOBS[EVAL_JOB].retryLimit },
          evalRunJob({ db, env, clock, log }),
        );
        handlers[REPRIORITISE_JOB] = wrapHandler(
          REPRIORITISE_JOB,
          runner,
          { retryLimit: JOBS[REPRIORITISE_JOB].retryLimit, recordSuccess: false },
          approvalsReprioritiseJob(housekeeping),
        );
        handlers[RECOVER_JOB] = wrapHandler(
          RECOVER_JOB,
          runner,
          { retryLimit: JOBS[RECOVER_JOB].retryLimit, recordSuccess: false },
          approvalsRecoverJob({
            ...housekeeping,
            notifier,
            requeue: async (a) => {
              await boss.send(
                EXECUTE_JOB,
                {
                  approvalId: a.id,
                  tenantId: a.tenantId,
                  traceId: a.traceId ?? newTraceId(),
                  parentJobId: null,
                },
                queuePolicy(EXECUTE_JOB),
              );
            },
          }),
        );
        const mail = {
          db,
          system,
          storage: createStorage(env),
          notifier,
          clock,
          log,
          env,
          graphTokens: graphTokenProvider(env, () => clock.now()),
          send: async (
            name: JobName,
            payload: Record<string, unknown>,
            options: {
              singletonKey?: string;
              singletonSeconds?: number;
              startAfterSeconds?: number;
              priority?: number;
            } = {},
          ) => {
            await boss.send(name, payload, {
              ...queuePolicy(name),
              singletonKey: options.singletonKey,
              singletonSeconds: options.singletonSeconds,
              startAfter: options.startAfterSeconds,
              ...(options.priority !== undefined ? { priority: options.priority } : {}),
            });
          },
        };
        handlers[WHATSAPP_INBOUND_JOB] = wrapHandler(
          WHATSAPP_INBOUND_JOB,
          runner,
          { retryLimit: JOBS[WHATSAPP_INBOUND_JOB].retryLimit },
          whatsappInboundJob({
            db,
            system,
            storage: createStorage(env),
            encryptionKey: env.ENCRYPTION_KEY,
            log,
            send: mail.send,
          }),
        );
        handlers[SYNC_JOB] = wrapHandler(
          SYNC_JOB,
          runner,
          { retryLimit: JOBS[SYNC_JOB].retryLimit },
          mailSyncJob(mail),
        );
        handlers[FORWARDING_JOB] = wrapHandler(
          FORWARDING_JOB,
          runner,
          { retryLimit: JOBS[FORWARDING_JOB].retryLimit },
          forwardingSyncJob({
            ...mail,
            env,
            ...(options.forwardingMailbox ? { mailbox: options.forwardingMailbox } : {}),
          }),
        );
        handlers[RENEW_JOB] = wrapHandler(
          RENEW_JOB,
          runner,
          { retryLimit: JOBS[RENEW_JOB].retryLimit },
          subscriptionsRenewJob(mail),
        );
        handlers[RECOVER_MESSAGES_JOB] = wrapHandler(
          RECOVER_MESSAGES_JOB,
          runner,
          { retryLimit: JOBS[RECOVER_MESSAGES_JOB].retryLimit, recordSuccess: false },
          messagesRecoverJob(mail),
        );
        handlers[BATCH_JOB] = wrapHandler(
          BATCH_JOB,
          runner,
          { retryLimit: JOBS[BATCH_JOB].retryLimit, recordSuccess: false },
          batchSummaryJob(mail),
        );
        handlers[MESSAGE_JOB] = wrapHandler(
          MESSAGE_JOB,
          runner,
          { retryLimit: JOBS[MESSAGE_JOB].retryLimit },
          messageReceivedJob({
            db,
            ai: createAiRuntime({ env, db, clock, log }),
            notifier,
            clock,
            log,
            retryLimit: JOBS[MESSAGE_JOB].retryLimit,
            appNow: env.APP_NOW,
            send: async (name, payload, parent) => {
              await boss.send(
                name,
                { ...payload, tenantId: parent.tenantId, traceId: parent.traceId, parentJobId: parent.jobId },
                queuePolicy(name),
              );
            },
          }),
        );
        const documents = {
          db,
          ai: createAiRuntime({ env, db, clock, log }),
          notifier,
          storage: createStorage(env),
          clock,
          log,
          appNow: env.APP_NOW,
          send: mail.send,
        };
        handlers[EXTRACT_JOB] = wrapHandler(
          EXTRACT_JOB,
          runner,
          { retryLimit: JOBS[EXTRACT_JOB].retryLimit },
          documentExtractJob({ ...documents, retryLimit: JOBS[EXTRACT_JOB].retryLimit }),
        );
        handlers[EMAILED_SHEET_JOB] = wrapHandler(
          EMAILED_SHEET_JOB,
          runner,
          { retryLimit: JOBS[EMAILED_SHEET_JOB].retryLimit },
          emailedSheetJob(documents),
        );
        handlers[CHECK_JOB] = wrapHandler(
          CHECK_JOB,
          runner,
          { retryLimit: JOBS[CHECK_JOB].retryLimit },
          checkDocumentsJob({ ...documents, retryLimit: JOBS[CHECK_JOB].retryLimit }),
        );
        // M14 rate memory: history imports and the prices read from past emails.
        const memory = { ...documents, env: mail.env, graphTokens: mail.graphTokens };
        handlers[HISTORY_IMPORT_JOB] = wrapHandler(
          HISTORY_IMPORT_JOB,
          runner,
          { retryLimit: JOBS[HISTORY_IMPORT_JOB].retryLimit },
          historyImportJob(memory),
        );
        handlers[BACKFILL_JOB] = wrapHandler(
          BACKFILL_JOB,
          runner,
          { retryLimit: JOBS[BACKFILL_JOB].retryLimit },
          mailBackfillJob(memory),
        );
        handlers[OBSERVE_JOB] = wrapHandler(
          OBSERVE_JOB,
          runner,
          { retryLimit: JOBS[OBSERVE_JOB].retryLimit },
          ratesObserveJob(memory),
        );
        handlers[SHADOW_JOB] = wrapHandler(
          SHADOW_JOB,
          runner,
          { retryLimit: JOBS[SHADOW_JOB].retryLimit },
          shadowRunJob(memory),
        );
        handlers[REEXTRACT_JOB] = wrapHandler(
          REEXTRACT_JOB,
          runner,
          { retryLimit: JOBS[REEXTRACT_JOB].retryLimit },
          ratesReextractJob(memory),
        );
        const invoices = { ...documents, system };
        handlers[INVOICE_JOB] = wrapHandler(
          INVOICE_JOB,
          runner,
          { retryLimit: JOBS[INVOICE_JOB].retryLimit },
          invoiceProcessJob(invoices),
        );
        handlers[ASK_SUPPLIER_JOB] = wrapHandler(
          ASK_SUPPLIER_JOB,
          runner,
          { retryLimit: JOBS[ASK_SUPPLIER_JOB].retryLimit },
          askSupplierJob(invoices),
        );
        handlers[BRIEF_JOB] = wrapHandler(
          BRIEF_JOB,
          runner,
          { retryLimit: JOBS[BRIEF_JOB].retryLimit, recordSuccess: false },
          briefJob(invoices),
        );
        handlers[OWNER_REPLY_JOB] = wrapHandler(
          OWNER_REPLY_JOB,
          runner,
          { retryLimit: JOBS[OWNER_REPLY_JOB].retryLimit },
          ownerReplyJob(invoices),
        );
        handlers[PRICE_JOB] = wrapHandler(
          PRICE_JOB,
          runner,
          { retryLimit: JOBS[PRICE_JOB].retryLimit },
          priceQuoteJob(invoices),
        );
        handlers[REDRAFT_JOB] = wrapHandler(
          REDRAFT_JOB,
          runner,
          { retryLimit: JOBS[REDRAFT_JOB].retryLimit },
          redraftForRuleJob(invoices),
        );
        handlers[RATES_REQUEST_JOB] = wrapHandler(
          RATES_REQUEST_JOB,
          runner,
          { retryLimit: JOBS[RATES_REQUEST_JOB].retryLimit },
          ratesRequestJob(invoices),
        );
        handlers[RATES_REPLY_JOB] = wrapHandler(
          RATES_REPLY_JOB,
          runner,
          { retryLimit: JOBS[RATES_REPLY_JOB].retryLimit },
          ratesReplyJob(invoices),
        );
        handlers[RATES_USE_OFFER_JOB] = wrapHandler(
          RATES_USE_OFFER_JOB,
          runner,
          { retryLimit: JOBS[RATES_USE_OFFER_JOB].retryLimit },
          ratesUseOfferJob(invoices),
        );
        handlers[RATES_REPLAN_JOB] = wrapHandler(
          RATES_REPLAN_JOB,
          runner,
          { retryLimit: JOBS[RATES_REPLAN_JOB].retryLimit },
          ratesReplanJob(invoices),
        );
        handlers[ADVISORY_READ_JOB] = wrapHandler(
          ADVISORY_READ_JOB,
          runner,
          { retryLimit: JOBS[ADVISORY_READ_JOB].retryLimit },
          advisoryReadJob(invoices),
        );
        handlers[ADVISORY_DRAFT_JOB] = wrapHandler(
          ADVISORY_DRAFT_JOB,
          runner,
          { retryLimit: JOBS[ADVISORY_DRAFT_JOB].retryLimit },
          advisoryDraftJob(invoices),
        );
        handlers[RATES_ADD_SUPPLIER_JOB] = wrapHandler(
          RATES_ADD_SUPPLIER_JOB,
          runner,
          { retryLimit: JOBS[RATES_ADD_SUPPLIER_JOB].retryLimit },
          ratesAddSupplierJob(invoices),
        );
        handlers[RATES_CHANGE_CONTACT_JOB] = wrapHandler(
          RATES_CHANGE_CONTACT_JOB,
          runner,
          { retryLimit: JOBS[RATES_CHANGE_CONTACT_JOB].retryLimit },
          ratesChangeContactJob(invoices),
        );
        const demoReplies = {
          db,
          clock,
          log,
          storage: createStorage(env),
          appNow: env.APP_NOW,
          send: mail.send,
        };
        handlers[DEMO_REPLIES_JOB] = wrapHandler(
          DEMO_REPLIES_JOB,
          runner,
          { retryLimit: JOBS[DEMO_REPLIES_JOB].retryLimit },
          demoSupplierRepliesJob(demoReplies),
        );
        handlers[DEMO_DELIVER_REPLY_JOB] = wrapHandler(
          DEMO_DELIVER_REPLY_JOB,
          runner,
          { retryLimit: JOBS[DEMO_DELIVER_REPLY_JOB].retryLimit },
          demoDeliverReplyJob(demoReplies),
        );
        handlers[RATES_DEADLINE_JOB] = wrapHandler(
          RATES_DEADLINE_JOB,
          runner,
          { retryLimit: JOBS[RATES_DEADLINE_JOB].retryLimit, recordSuccess: false },
          ratesDeadlineJob(invoices),
        );
        handlers[CONCIERGE_JOB] = wrapHandler(
          CONCIERGE_JOB,
          runner,
          { retryLimit: JOBS[CONCIERGE_JOB].retryLimit },
          conciergeReplyJob(invoices),
        );
        handlers[MARGIN_SCAN_JOB] = wrapHandler(
          MARGIN_SCAN_JOB,
          runner,
          { retryLimit: JOBS[MARGIN_SCAN_JOB].retryLimit, recordSuccess: false },
          marginScanJob(invoices),
        );
        handlers[MEMORY_PATTERNS_JOB] = wrapHandler(
          MEMORY_PATTERNS_JOB,
          runner,
          { retryLimit: JOBS[MEMORY_PATTERNS_JOB].retryLimit, recordSuccess: false },
          memoryPatternsJob({ ...documents, system }),
        );
        handlers[KNOWLEDGE_INGEST_JOB] = wrapHandler(
          KNOWLEDGE_INGEST_JOB,
          runner,
          { retryLimit: JOBS[KNOWLEDGE_INGEST_JOB].retryLimit },
          knowledgeIngestJob({ ...documents, retryLimit: JOBS[KNOWLEDGE_INGEST_JOB].retryLimit }),
        );
        handlers[TENDER_PARSE_JOB] = wrapHandler(
          TENDER_PARSE_JOB,
          runner,
          { retryLimit: JOBS[TENDER_PARSE_JOB].retryLimit },
          tenderParseJob({ ...documents, retryLimit: JOBS[TENDER_PARSE_JOB].retryLimit }),
        );
        handlers[TENDER_PRICE_JOB] = wrapHandler(
          TENDER_PRICE_JOB,
          runner,
          { retryLimit: JOBS[TENDER_PRICE_JOB].retryLimit },
          tenderPriceJob({ ...documents, retryLimit: JOBS[TENDER_PRICE_JOB].retryLimit }),
        );
        const credit = { ...invoices, env };
        handlers[AR_SCAN_JOB] = wrapHandler(
          AR_SCAN_JOB,
          runner,
          { retryLimit: JOBS[AR_SCAN_JOB].retryLimit, recordSuccess: false },
          arScanJob(credit),
        );
        handlers[AR_REPLY_JOB] = wrapHandler(
          AR_REPLY_JOB,
          runner,
          { retryLimit: JOBS[AR_REPLY_JOB].retryLimit },
          arReplyJob(credit),
        );
        handlers[FOLLOWUP_SCAN_JOB] = wrapHandler(
          FOLLOWUP_SCAN_JOB,
          runner,
          { retryLimit: JOBS[FOLLOWUP_SCAN_JOB].retryLimit, recordSuccess: false },
          followupScanJob(invoices),
        );
        handlers[QUOTE_REPLY_JOB] = wrapHandler(
          QUOTE_REPLY_JOB,
          runner,
          { retryLimit: JOBS[QUOTE_REPLY_JOB].retryLimit },
          quoteReplyJob(invoices),
        );
        handlers[DORMANT_SCAN_JOB] = wrapHandler(
          DORMANT_SCAN_JOB,
          runner,
          { retryLimit: JOBS[DORMANT_SCAN_JOB].retryLimit, recordSuccess: false },
          dormantScanJob(invoices),
        );
        handlers[REPORTS_JOB] = wrapHandler(
          REPORTS_JOB,
          runner,
          { retryLimit: JOBS[REPORTS_JOB].retryLimit, recordSuccess: false },
          reportsJob({ ...invoices, appUrl: env.APP_URL }),
        );
        handlers[REQUIREMENTS_JOB] = wrapHandler(
          REQUIREMENTS_JOB,
          runner,
          { retryLimit: JOBS[REQUIREMENTS_JOB].retryLimit, recordSuccess: false },
          requirementsScanJob(invoices),
        );
        handlers[TRACKING_READ_JOB] = wrapHandler(
          TRACKING_READ_JOB,
          runner,
          { retryLimit: JOBS[TRACKING_READ_JOB].retryLimit },
          trackingReadJob(invoices),
        );
        handlers[FREE_TIME_JOB] = wrapHandler(
          FREE_TIME_JOB,
          runner,
          { retryLimit: JOBS[FREE_TIME_JOB].retryLimit, recordSuccess: false },
          freeTimeScanJob(invoices),
        );
        handlers[INVOICE_BATCH_JOB] = wrapHandler(
          INVOICE_BATCH_JOB,
          runner,
          { retryLimit: JOBS[INVOICE_BATCH_JOB].retryLimit, recordSuccess: false },
          batchReadyJob(invoices),
        );
        handlers[EXECUTE_JOB] = wrapHandler(
          EXECUTE_JOB,
          runner,
          { retryLimit: JOBS[EXECUTE_JOB].retryLimit },
          approvalExecuteJob({
            db,
            env,
            storage: createStorage(env),
            notifier,
            clock,
            log,
            retryLimit: JOBS[EXECUTE_JOB].retryLimit,
            onExecuted: async (done) => {
              if (done.isDemo && done.kind === 'send_rate_requests' && done.subjectId)
                await boss.send(
                  DEMO_REPLIES_JOB,
                  { tenantId: done.tenantId, traceId: done.traceId, rateRequestId: done.subjectId },
                  { ...queuePolicy(DEMO_REPLIES_JOB), singletonKey: `demo-replies:${done.subjectId}` },
                );
            },
            requeue: async (approvalId, tenantId, startAfterSeconds) => {
              await boss.send(
                EXECUTE_JOB,
                { approvalId, tenantId, traceId: newTraceId() },
                {
                  ...queuePolicy(EXECUTE_JOB),
                  startAfter: startAfterSeconds,
                  singletonKey: `held:${approvalId}:${Date.now()}`,
                },
              );
            },
          }),
        );
      }
      // Every queue exists, so the web app can send to it, even before its handler arrives.
      for (const [name, def] of Object.entries(JOBS) as Array<[JobName, JobDefinition]>) {
        // pg-boss fixes a queue's policy when it is created: a queue made before its policy changed is
        // recreated (its waiting jobs are re-derivable runs, such as a shipment's cross-check).
        const existing = await boss.getQueue(name);
        if (existing && def.policy && existing.policy !== def.policy) {
          log.warn({ event: 'queue.recreated', queue: name, from: existing.policy, to: def.policy });
          await boss.deleteQueue(name);
        }
        await boss.createQueue(name, queueCreatePolicy(name));
        const handler = handlers[name];
        if (!handler) continue;
        if (def.cron && options.env?.WORKER_SCHEDULES !== false)
          await boss.schedule(name, def.cron, {}, { tz: 'UTC' });
        await boss.work(
          name,
          {
            pollingIntervalSeconds: options.pollingIntervalSeconds ?? 2,
            ...(def.concurrency ? { localConcurrency: def.concurrency } : {}),
          },
          handler,
        );
      }
      state.queueStarted = true;
      await beat();
      interval = setInterval(() => void beat(), beatIntervalMs);
      if (options.healthPort > 0) health = await startHealthServer(options.healthPort, () => state, healthy);
      log.info({ event: 'worker.started', instanceId, version: options.version }, 'Marsa worker started');
    },
    async stop() {
      if (interval) clearInterval(interval);
      await new Promise<void>((resolve) => (health ? health.close(() => resolve()) : resolve()));
      await boss.stop({ graceful: true, timeout: 10_000 });
      await db.close();
      log.info({ event: 'worker.stopped', instanceId });
    },
  };
}
