import { describe, expect, it } from 'vitest';
import { actualValue, draftExpectation, Expected } from './golden';
import { renderReport } from './report';
import { summarize, type CaseResult } from './runner';

const result = (id: string, expected: string, actual: string, refsOk = true): CaseResult => ({
  id,
  passed: expected === actual && refsOk,
  aiCallId: `call-${id}`,
  traceId: `trace-${id}`,
  error: null,
  latencyMs: 1000,
  costUsd: null,
  model: 'm',
  output: {},
  fields: [
    {
      field: 'classification',
      passed: expected === actual,
      score: expected === actual ? 1 : 0,
      expected,
      actual,
      critical: true,
    },
    {
      field: 'references',
      passed: refsOk,
      score: refsOk ? 1 : 0.5,
      expected: ['A'],
      actual: refsOk ? ['A'] : [],
      critical: true,
    },
  ],
});

describe('actualValue', () => {
  it('reads dot paths and maps reference objects to their values', () => {
    const out = { classification: 'booking', references: [{ kind: 'mbl', value: 'X1' }], a: { b: 2 } };
    expect(actualValue(out, 'classification')).toBe('booking');
    expect(actualValue(out, 'references')).toEqual(['X1']);
    expect(actualValue(out, 'a.b')).toBe(2);
    expect(actualValue(out, 'a.c.d')).toBeUndefined();
    expect(actualValue(null, 'x')).toBeUndefined();
  });

  it('maps over lists with *', () => {
    const out = {
      containers: [
        { number: { value: 'MSKU4821930', confidence: 0.9 } },
        { number: { value: 'TGHU8452112', confidence: 0.8 } },
      ],
      shipper: { name: { value: 'Gulf Steel Works LLC' } },
    };
    expect(actualValue(out, 'containers.*.number.value')).toEqual(['MSKU4821930', 'TGHU8452112']);
    expect(actualValue(out, 'shipper.name.value')).toBe('Gulf Steel Works LLC');
    expect(actualValue({ containers: null }, 'containers.*.number.value')).toBeUndefined();
  });
});

describe('summarize (10-testing §4.3)', () => {
  it('passes when every field and class meets its threshold', () => {
    const s = summarize(
      'message.classify',
      [result('1', 'booking', 'booking'), result('2', 'other', 'other')],
      new Map([['trace-1', 0.001]]),
    );
    expect(s).toMatchObject({ cases: 2, passed: 2, passRate: 1, thresholdsPassed: true, costUsd: 0.001 });
    expect(s.latencyP50Ms).toBe(1000);
  });

  it('fails on a critical field below 98 %, a class below 85 % and invoice/quote confusion', () => {
    const results = [
      ...Array.from({ length: 19 }, (_, i) => result(`q${i}`, 'quote_request', 'quote_request')),
      result('x', 'supplier_invoice', 'quote_request', false),
    ];
    const s = summarize('message.classify', results);
    expect(s.thresholdsPassed).toBe(false);
    expect(s.failures).toEqual([
      'classification: 95% < 98%',
      'references: 95% < 98%',
      'supplier_invoice 0% < 85%',
      '1 supplier_invoice ↔ quote_request confusions',
    ]);
    const report = renderReport({
      summary: s,
      results,
      date: '2026-10-25',
      provider: 'fake',
      models: {},
      promptVersion: 1,
      runId: null,
    });
    expect(report).toContain('# Eval: message.classify v1 (2026-10-25)');
    expect(report).toContain('- Thresholds: NOT met');
    expect(report).toContain('| supplier_invoice | 1 | 0 | 0% | quote_request 1 |');
    expect(report).toContain('### x');
  });

  it('an empty suite fails', () => {
    expect(summarize('s', [])).toMatchObject({
      thresholdsPassed: false,
      failures: ['the suite has no cases'],
    });
  });

  it('a provider error fails the run', () => {
    const r = { ...result('e', 'booking', 'booking'), passed: false, error: 'timeout: slow' };
    expect(summarize('s', [r]).thresholdsPassed).toBe(false);
  });
});

describe('draftExpectation', () => {
  it('drafts exact fields, set-matched references and skips free text', () => {
    const draft = draftExpectation({
      classification: 'booking',
      confidence: 0.9,
      language: 'en',
      isAutoReply: false,
      references: [{ kind: 'quote_number', value: 'Q-1188', quote: 'Q-1188' }],
      summary: 'x',
      notes: null,
    });
    expect(draft.fields).toEqual({
      classification: { value: 'booking', scorer: 'exact', critical: true },
      language: { value: 'en', scorer: 'exact' },
      isAutoReply: { value: false, scorer: 'exact' },
      references: { value: ['Q-1188'], scorer: 'setMatch', critical: true },
    });
    expect(Expected.parse(draft)).toEqual(draft);
  });
});
