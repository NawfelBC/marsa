import type { Clock } from '@marsa/core/clock';
import type { Env } from '@marsa/core/env';
import type { Db } from '@marsa/db';
import type { Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { describe, expect, it } from 'vitest';
import { evalRunJob } from './eval-run';

const deps = {
  db: {} as Db,
  env: { GEMINI_API_KEY: 'test-key' } as Env,
  clock: {} as Clock,
  log: {} as Logger,
};
const job = (data: Record<string, unknown>) =>
  ({ id: 'j1', name: 'eval.run', data }) as unknown as Job<unknown>;

describe('eval.run for a company (D9)', () => {
  it('refuses to run a company golden test on recordings', async () => {
    await expect(
      evalRunJob(deps)(
        job({ suite: 'brief.write', provider: 'fake', tenantId: '7c9e6679-7425-40de-944b-e07fc1f90ae7' }),
      ),
    ).rejects.toThrow(/live model/);
  });

  it('refuses a tenant that is not an id', async () => {
    await expect(
      evalRunJob(deps)(job({ suite: 'brief.write', provider: 'gemini', tenantId: 'forged' })),
    ).rejects.toThrow();
  });
});
