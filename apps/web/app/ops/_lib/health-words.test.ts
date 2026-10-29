import type { HealthKey, HealthLevel } from '@marsa/core/ops/health';
import { describe, expect, it } from 'vitest';
import { healthWords } from './health-words';

const ok: Record<HealthKey, HealthLevel> = {
  mailSync: 'ok',
  queue: 'ok',
  failedJobs: 'ok',
  aiErrors: 'ok',
  aiBudget: 'ok',
  approvals: 'ok',
  needsReview: 'ok',
  brief: 'ok',
  connections: 'ok',
};

describe('healthWords', () => {
  it('says Healthy when nothing is amber or red', () => {
    expect(healthWords(ok)).toBe('Healthy');
  });
  it('names the red problems before the amber ones', () => {
    expect(healthWords({ ...ok, approvals: 'warn', brief: 'bad' })).toBe('Brief missed, Approvals waiting');
  });
  it('names two and counts the rest', () => {
    expect(
      healthWords({ ...ok, mailSync: 'warn', queue: 'warn', connections: 'bad', aiErrors: 'warn' }),
    ).toBe('Connection error, Mail sync late +2');
  });
});
