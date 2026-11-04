import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEMO_MAILBOXES } from '../identity';
import { ALL_DEMO_ORGANIZATIONS } from '../organizations';
import { renderDemoText, replyScenarioOf, SUPPLIER_REPLY_SCRIPTS } from '../procurement';
import { DEMO_SCENARIOS, scenarioByKey } from './index';

const COMMITTED = join(new URL('../../../', import.meta.url).pathname, 'committed');

describe('demo scenarios (09 §3.3)', () => {
  it('are the thirteen of the spec (M14 the rate-memory quote, M15 the two procurement ones, M16 the advisory), in order, each with exactly one way in', () => {
    expect(DEMO_SCENARIOS.map((s) => s.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    expect(new Set(DEMO_SCENARIOS.map((s) => s.key)).size).toBe(13);
    for (const s of DEMO_SCENARIOS) {
      expect([s.email, s.whatsapp, s.open].filter(Boolean)).toHaveLength(1);
      if (!s.open) expect(s.doneWhen.length).toBeGreaterThan(0);
    }
    expect(DEMO_SCENARIOS.filter((s) => s.full).map((s) => s.number)).toEqual([8, 9]);
    expect(scenarioByKey('partner_rate')?.number).toBe(6);
    // Run after scenarios 1 and 7 (Q-1195, Q-1196), it drafts Q-1197.
    expect(scenarioByKey('rate_memory_quote')).toMatchObject({ number: 10, full: false });
    expect(scenarioByKey('dg_sea_export')).toMatchObject({ number: 11, full: false });
    expect(scenarioByKey('air_import')).toMatchObject({ number: 12, full: false });
    expect(scenarioByKey('carrier_advisory')).toMatchObject({ number: 13, full: false });
  });

  it('the procurement scenarios: every scripted supplier is a demo organisation, and dates follow the day (B259)', () => {
    const names = new Set(ALL_DEMO_ORGANIZATIONS.map((o) => o.key));
    for (const s of SUPPLIER_REPLY_SCRIPTS) expect(names.has(s.supplier), s.supplier).toBe(true);
    expect(SUPPLIER_REPLY_SCRIPTS.filter((s) => s.scenario === 'dg_sea_export')).toHaveLength(8);
    expect(SUPPLIER_REPLY_SCRIPTS.filter((s) => s.scenario === 'air_import')).toHaveLength(3);
    expect(renderDemoText('valid {{date+21}}, ready {{day+5}}', '2026-11-04')).toBe(
      'valid 25 November 2026, ready Mon 9 Nov',
    );
    expect(replyScenarioOf({ mode: 'sea_fcl', originCode: 'AEJEA', destinationCode: 'NLRTM' })).toBe(
      'dg_sea_export',
    );
    expect(replyScenarioOf({ mode: 'air', originCode: 'CNPVG', destinationCode: 'AEDXB' })).toBe(
      'air_import',
    );
    expect(replyScenarioOf({ mode: 'air', originCode: 'AEDXB', destinationCode: 'DEFRA' })).toBeNull();
  });

  it('send to the demo mailboxes, with every attachment committed', () => {
    for (const s of DEMO_SCENARIOS) {
      if (!s.email) continue;
      expect(DEMO_MAILBOXES.map((m) => m.purpose)).toContain(s.email.mailbox);
      for (const a of s.email.attachments) expect(existsSync(join(COMMITTED, a.file)), a.file).toBe(true);
    }
  });

  it('the partner reply comes from the partner asked, with the request reference', () => {
    const s = scenarioByKey('partner_rate')!;
    const rift = ALL_DEMO_ORGANIZATIONS.find((o) => o.key === 'ea_rift')!;
    expect(rift.emails).toContain(s.email!.fromAddress);
    expect(s.email!.subject).toContain('[RR-1001]');
  });
});
