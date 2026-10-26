import type { AiRuntime } from '@marsa/ai';
import type { Clock } from '@marsa/core/clock';
import { isNoiseAttachment } from '@marsa/core/inbound';
import { clockTime } from '@marsa/core/metrics';
import { localDateString, zonedTime } from '@marsa/core/time';
import { askSupplierToCorrect, prepareBatch, processInvoiceFile } from '@marsa/crew';
import {
  forTenant,
  inboxRepo,
  payablesSystemRepo,
  supplierInvoicesRepo,
  systemContext,
  tenantsRepo,
  type Db,
  type SystemDb,
} from '@marsa/db';
import type { FileStorage, Notifier } from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { z } from 'zod';
import { policyExecute, type SendJob } from './policy-execute';

// The Accounts Payable Officer's queues (02 §3.4): `invoice.process` reads the invoice files of an email
// (or one file the Documentation Officer identified); `invoices.batch_ready` puts the day's clean
// invoices into one approval at the tenant's batch time (D8). An AI outage retries the reading.

export const INVOICE_JOB = 'invoice.process' satisfies JobName;
export const BATCH_JOB = 'invoices.batch_ready' satisfies JobName;
export const ASK_SUPPLIER_JOB = 'invoice.ask_supplier' satisfies JobName;

const Payload = z
  .object({
    tenantId: z.uuid(),
    traceId: z.string(),
    messageId: z.uuid().optional(),
    fileId: z.uuid().optional(),
  })
  .refine((p) => p.messageId || p.fileId, 'messageId or fileId');

export interface InvoiceJobDeps {
  db: Db;
  system: () => SystemDb;
  ai: AiRuntime;
  notifier: Notifier;
  storage: FileStorage;
  clock: Clock;
  log: Logger;
  appNow?: string | undefined;
  send?: SendJob;
}

async function setup(deps: InvoiceJobDeps, tenantId: string, traceId: string) {
  const scope = forTenant(deps.db, systemContext(tenantId, traceId, 'accounts_payable_officer'));
  const [mode, rules, now, tenant] = await Promise.all([
    tenantsRepo.crewMode(scope, 'accounts_payable_officer'),
    tenantsRepo.getRules(scope),
    tenantsRepo.businessNow(scope, deps.clock.now(), deps.appNow),
    tenantsRepo.getTenant(scope),
  ]);
  return { scope, off: mode === 'off', rules, now, tenant };
}

export function invoiceProcessJob(deps: InvoiceJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = Payload.parse(job.data);
    const { scope, off, rules, now } = await setup(deps, data.tenantId, data.traceId);
    if (off) {
      deps.log.info({
        event: 'invoice.skipped',
        reason: 'crew_off',
        messageId: data.messageId,
        fileId: data.fileId,
      });
      return;
    }
    let fileIds: string[] = data.fileId ? [data.fileId] : [];
    if (data.messageId) {
      const message = await inboxRepo.getForProcessing(scope, data.messageId);
      fileIds = (message?.attachments ?? [])
        .filter(
          (a) =>
            !isNoiseAttachment({
              filename: a.filename,
              contentType: a.mimeType,
              sizeBytes: a.sizeBytes,
              isInline: false,
            }),
        )
        .map((a) => a.id);
    }
    for (const fileId of fileIds) {
      // An outage throws (AiUnavailable) and the job retries; files already read are skipped then.
      const outcome = await processInvoiceFile(
        {
          scope,
          ai: deps.ai,
          notifier: deps.notifier,
          storage: deps.storage,
          rules,
          now,
          jobId: job.id,
          log: deps.log,
        },
        { fileId },
      );
      deps.log.info({ event: 'invoice.processed', fileId, kind: outcome.kind });
    }
  };
}

export function batchReadyJob(deps: InvoiceJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const system = deps.system();
    for (const t of await payablesSystemRepo.payablesTenants(system)) {
      const { scope, off, rules, now, tenant } = await setup(deps, t.tenantId, system.traceId);
      if (off) continue;
      // At or after the tenant's batch time, local time, once a day.
      if (clockTime(now, tenant.timezone) < rules.invoices.invoiceBatchTime) continue;
      const day = localDateString(now, tenant.timezone);
      const batchTime = zonedTime(day, rules.invoices.invoiceBatchTime, tenant.timezone);
      if (await supplierInvoicesRepo.batchPreparedOn(scope, day, batchTime)) continue;
      const batch = await prepareBatch(
        {
          scope,
          ai: deps.ai,
          notifier: deps.notifier,
          storage: deps.storage,
          rules,
          now,
          jobId: job.id,
          log: deps.log,
          ...policyExecute(deps.send, scope),
        },
        { timeZone: tenant.timezone },
      );
      if (batch)
        deps.log.info({ event: 'invoices.batch_prepared', tenantId: t.tenantId, count: batch.count });
    }
  };
}

const AskPayload = z.object({
  tenantId: z.uuid(),
  traceId: z.string(),
  invoiceId: z.uuid(),
  /** The person's click: the same click queued twice drafts one email. */
  requestKey: z.string().min(1).max(80),
});

export function askSupplierJob(deps: InvoiceJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = AskPayload.parse(job.data);
    const { scope, rules, now } = await setup(deps, data.tenantId, data.traceId);
    // Asked by a person: drafted even when the crew member is off (nothing is sent without approval).
    const result = await askSupplierToCorrect(
      {
        scope,
        ai: deps.ai,
        notifier: deps.notifier,
        storage: deps.storage,
        rules,
        now,
        jobId: job.id,
        log: deps.log,
      },
      { invoiceId: data.invoiceId, requestKey: data.requestKey },
    );
    deps.log.info({
      event: 'invoice.ask_supplier',
      invoiceId: data.invoiceId,
      ...(result.ok ? { approvalId: result.approvalId } : { reason: result.reason }),
    });
  };
}
