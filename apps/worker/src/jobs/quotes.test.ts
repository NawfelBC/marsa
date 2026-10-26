import { describe, expect, it } from 'vitest';
import { sendInContext } from './quotes';

describe('jobs queued from a job', () => {
  it('carry the tenant and the trace of the job that queued them', async () => {
    const sent: Array<[string, Record<string, unknown>]> = [];
    const send = sendInContext(async (name, payload) => void sent.push([name, payload]), {
      tenantId: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
      traceId: 'MR-1',
    });
    await send('rates.request', { quoteId: 'q1', tenantId: 'someone-else' });
    expect(sent).toEqual([
      ['rates.request', { quoteId: 'q1', tenantId: '7c9e6679-7425-40de-944b-e07fc1f90ae7', traceId: 'MR-1' }],
    ]);
  });
});
