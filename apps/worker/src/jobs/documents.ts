import type { AiRuntime } from '@marsa/ai';
import type { Clock } from '@marsa/core/clock';
import { WAITING_FOR_AI_DOCUMENT } from '@marsa/core/copy';
import { AiUnavailable, checkDocuments, extractFile } from '@marsa/crew';
import { documentsRepo, forTenant, systemContext, tenantsRepo, type Db } from '@marsa/db';
import type { FileStorage, Notifier } from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { z } from 'zod';

// The Documentation Officer's queues (02 §3.2): `document.extract` reads one file (from an email or an
// upload); `shipment.check_documents` compares a shipment's documents whenever its set changed. An AI
// outage retries the extraction (5 times over about 30 minutes); the last attempt leaves the documents
// failed with "Waiting for AI" and the job failed in /ops with a Retry.

export const EXTRACT_JOB = 'document.extract' satisfies JobName;
export const CHECK_JOB = 'shipment.check_documents' satisfies JobName;

const ExtractPayload = z.object({ fileId: z.uuid(), tenantId: z.uuid(), traceId: z.string() });
const CheckPayload = z.object({ shipmentId: z.uuid(), tenantId: z.uuid(), traceId: z.string() });

export interface DocumentJobDeps {
  db: Db;
  ai: AiRuntime;
  notifier: Notifier;
  storage: FileStorage;
  clock: Clock;
  log: Logger;
  retryLimit: number;
  appNow?: string | undefined;
  send: (
    job: JobName,
    payload: Record<string, unknown>,
    options: { singletonKey?: string; singletonSeconds?: number; startAfterSeconds?: number },
  ) => Promise<void>;
}

export const WAITING_FOR_AI_DOC = WAITING_FOR_AI_DOCUMENT;

async function setup(deps: DocumentJobDeps, tenantId: string, traceId: string) {
  const scope = forTenant(deps.db, systemContext(tenantId, traceId, 'documentation_officer'));
  const mode = await tenantsRepo.crewMode(scope, 'documentation_officer');
  const [rules, now] = await Promise.all([
    tenantsRepo.getRules(scope),
    tenantsRepo.businessNow(scope, deps.clock.now(), deps.appNow),
  ]);
  return { scope, off: mode === 'off', rules, now };
}

export function documentExtractJob(deps: DocumentJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = ExtractPayload.parse(job.data);
    const { scope, off, rules, now } = await setup(deps, data.tenantId, data.traceId);
    if (off) {
      deps.log.info({ event: 'document.skipped', reason: 'crew_off', fileId: data.fileId });
      return;
    }
    let outcome;
    try {
      outcome = await extractFile(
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
        { fileId: data.fileId },
      );
    } catch (error) {
      if (error instanceof AiUnavailable && job.retryCount >= deps.retryLimit) {
        for (const d of await documentsRepo.documentsOfFile(scope, data.fileId)) {
          if (d.status === 'received' || d.status === 'extracting') {
            await documentsRepo.markFailed(scope, d.id, WAITING_FOR_AI_DOC);
          }
        }
      }
      throw error;
    }
    if (outcome.kind === 'extracted' && outcome.supplierInvoice) {
      await deps.send(
        'invoice.process',
        { fileId: data.fileId, tenantId: data.tenantId, traceId: data.traceId, parentJobId: job.id },
        {},
      );
    }
    // An arrival notice or delivery order also carries milestones and free days (FEATURES-WOW §6).
    if (outcome.kind === 'extracted')
      for (const d of outcome.documents.filter(
        (x) => x.docType === 'arrival_notice' || x.docType === 'delivery_order',
      ))
        await deps.send(
          'tracking.read',
          { documentId: d.id, tenantId: data.tenantId, traceId: data.traceId, parentJobId: job.id },
          {},
        );
    // B281: a rate sheet sent by email is offered to a person for import (Pricing Officer).
    if (outcome.kind === 'extracted' && outcome.documents.some((d) => d.docType === 'rate_sheet'))
      await deps.send(
        'ratesheet.propose',
        { fileId: data.fileId, tenantId: data.tenantId, traceId: data.traceId, parentJobId: job.id },
        { singletonKey: `ratesheet:${data.fileId}`, singletonSeconds: 600 },
      );
    const shipmentIds = 'shipmentIds' in outcome ? outcome.shipmentIds : [];
    for (const shipmentId of shipmentIds) {
      // The queue keeps one waiting and one running check per shipment (stately): files of one email that
      // land within seconds fold into the waiting check, and a file read while a check runs queues the
      // next one, so the last file is always checked and two checks never overlap (review M4).
      await deps.send(
        CHECK_JOB,
        { shipmentId, tenantId: data.tenantId, traceId: data.traceId, parentJobId: job.id },
        { singletonKey: `check:${shipmentId}`, startAfterSeconds: 5 },
      );
    }
  };
}

export function checkDocumentsJob(deps: DocumentJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = CheckPayload.parse(job.data);
    const { scope, off, rules, now } = await setup(deps, data.tenantId, data.traceId);
    if (off) {
      deps.log.info({ event: 'documents.check_skipped', reason: 'crew_off', shipmentId: data.shipmentId });
      return;
    }
    const outcome = await checkDocuments(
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
      data.shipmentId,
    );
    deps.log.info({ event: 'documents.checked', shipmentId: data.shipmentId, ...outcome });
  };
}
