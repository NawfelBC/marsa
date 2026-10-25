import { describe, expect, it } from 'vitest';
import { JOBS, isJobName, jobDefinition } from './registry';

describe('job registry', () => {
  it('knows its jobs and nothing else', () => {
    expect(isJobName('worker.heartbeat')).toBe(true);
    expect(isJobName('toString')).toBe(false);
    expect(jobDefinition('nope')).toBeNull();
  });

  it('the approval executor is never re-run from the console (07 §4.2)', () => {
    expect(jobDefinition('approval.execute')?.noRerun).toBe(true);
  });

  it('every definition is usable by pg-boss', () => {
    for (const [name, def] of Object.entries(JOBS)) {
      expect(def.retryLimit, name).toBeGreaterThanOrEqual(0);
      expect(def.expireInSeconds, name).toBeGreaterThan(0);
      if ('cron' in def) expect(def.cron.split(' '), name).toHaveLength(5);
    }
  });
});
