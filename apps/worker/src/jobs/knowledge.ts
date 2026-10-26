import type { AiRuntime } from '@marsa/ai';
import type { Clock } from '@marsa/core/clock';
import { ingestSource } from '@marsa/crew';
import { forTenant, knowledgeRepo, systemContext, tenantsRepo, type Db } from '@marsa/db';
import type { FileStorage } from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { z } from 'zod';

// `knowledge.ingest` (02 §3.13): a source added or replaced in Settings › Knowledge is read, cut into
// chunks and embedded. A source still failing after the last attempt says so in Settings.

export const KNOWLEDGE_INGEST_JOB = 'knowledge.ingest' satisfies JobName;

export interface KnowledgeJobDeps {
  db: Db;
  ai: AiRuntime;
  storage: FileStorage;
  clock: Clock;
  log: Logger;
  appNow?: string | undefined;
  retryLimit: number;
}

const Payload = z.object({ tenantId: z.uuid(), traceId: z.string(), sourceId: z.uuid() });

export function knowledgeIngestJob(deps: KnowledgeJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = Payload.parse(job.data);
    const scope = forTenant(deps.db, systemContext(data.tenantId, data.traceId, 'knowledge_officer'));
    const now = await tenantsRepo.businessNow(scope, deps.clock.now(), deps.appNow);
    try {
      const outcome = await ingestSource(
        { scope, ai: deps.ai, storage: deps.storage, now, jobId: job.id, log: deps.log },
        data.sourceId,
      );
      deps.log.info({ event: 'knowledge.ingested', sourceId: data.sourceId, ...outcome });
    } catch (error) {
      if (job.retryCount >= deps.retryLimit)
        await knowledgeRepo.setSourceStatus(scope, data.sourceId, { status: 'failed', now });
      throw error;
    }
  };
}
