import { describe, expect, it } from 'vitest';
import { describeError, errorFingerprint, inAppFrames, normaliseErrorMessage } from './fingerprint';

const stack = (line: number) => `TypeError: Cannot read properties of undefined (reading 'id')
    at shipmentRow (/srv/marsa/packages/db/src/repos/shipment-views.ts:${line}:12)
    at Array.map (<anonymous>)
    at async listRows (/srv/marsa/packages/db/src/repos/shipment-views.ts:210:5)
    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)
    at async Page (/srv/marsa/apps/web/.next/server/app/app/shipments/page.js:1:2000)
    at async render (/srv/marsa/node_modules/next/dist/server/render.js:10:1)`;

describe('normaliseErrorMessage', () => {
  it.each([
    ['Shipment 0b6f2a1e-4c3d-4e5f-9a8b-7c6d5e4f3a2b not found', 'Shipment <uuid> not found'],
    ['Trace 01JBX4T7QK2Z9P8M7N6V5C4D3E failed', 'Trace <ulid> failed'],
    ['Reference MR-7K2Q-9XH4', 'Reference <ref>'],
    ['Duplicate key "Q-1194" for tenant', 'Duplicate key <str> for tenant'],
    ['Timeout after 30000 ms (attempt 2)', 'Timeout after <n> ms (attempt <n>)'],
    ['Bounce from faisal@kanzaracargo.ae', 'Bounce from <email>'],
    ['  many   spaces\n here ', 'many spaces here'],
  ])('%s', (input, expected) => expect(normaliseErrorMessage(input)).toBe(expected));
});

describe('inAppFrames', () => {
  it('keeps the first three in-app frames without line numbers, dependencies or Node internals', () => {
    expect(inAppFrames(stack(41))).toEqual([
      'shipmentRow (packages/db/src/repos/shipment-views.ts)',
      'listRows (packages/db/src/repos/shipment-views.ts)',
    ]);
  });

  it('handles a missing or frameless stack', () => {
    expect(inAppFrames(undefined)).toEqual([]);
    expect(inAppFrames('Error: boom')).toEqual([]);
  });
});

describe('errorFingerprint', () => {
  const base = { type: 'TypeError', message: "Cannot read properties of undefined (reading 'id')" };

  it('groups occurrences that differ only in ids, numbers and line numbers', () => {
    expect(errorFingerprint({ ...base, stack: stack(41) })).toBe(
      errorFingerprint({ ...base, stack: stack(97) }),
    );
    expect(errorFingerprint({ type: 'Error', message: 'Shipment 1 not found' })).toBe(
      errorFingerprint({ type: 'Error', message: 'Shipment 2 not found' }),
    );
  });

  it('separates different types, messages and code paths', () => {
    const fp = errorFingerprint({ ...base, stack: stack(41) });
    expect(errorFingerprint({ ...base, type: 'RangeError', stack: stack(41) })).not.toBe(fp);
    expect(errorFingerprint({ ...base, message: 'Other', stack: stack(41) })).not.toBe(fp);
    expect(errorFingerprint({ ...base, stack: stack(41).replace(/shipmentRow/, 'quoteRow') })).not.toBe(fp);
    expect(fp).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe('fingerprints across deploys', () => {
  const prod = (hash: string, fn: string) => `Error: Shipment 7 not found
    at ${fn} (/app/apps/web/.next/server/chunks/ssr/_${hash}._.js:1:2000)
    at async ${fn}2 (/app/apps/web/.next/server/chunks/ssr/apps_web_app_page_${hash}._.js:1:910)
    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)`;

  it('a new build (other chunk hashes, other minified names) keeps the same group', () => {
    expect(
      errorFingerprint({
        type: 'Error',
        message: 'Shipment 7 not found',
        stack: prod('1ua_56udh98n7', 'em'),
      }),
    ).toBe(
      errorFingerprint({
        type: 'Error',
        message: 'Shipment 9 not found',
        stack: prod('2kq_x81mmd02a', 'tq'),
      }),
    );
  });
});

describe('describeError', () => {
  it('reads errors and thrown non-errors', () => {
    expect(describeError(new RangeError('bad'))).toMatchObject({ type: 'RangeError', message: 'bad' });
    expect(describeError('plain')).toEqual({ type: 'string', message: 'plain' });
    expect(describeError({ code: 1 })).toEqual({ type: 'object', message: '{"code":1}' });
    expect(describeError(undefined)).toEqual({ type: 'undefined', message: 'undefined' });
  });

  it('folds the cause chain into the message and stack', () => {
    const timeout = new Error('connect ETIMEDOUT 10.40.2.4:5432');
    const failed = new Error('Failed query: select 1', { cause: timeout });
    const described = describeError(failed);
    expect(described.message).toBe('Failed query: select 1: connect ETIMEDOUT 10.40.2.4:5432');
    expect(described.stack).toContain('caused by: Error: connect ETIMEDOUT');
  });

  it('stops on a cause cycle', () => {
    const a = new Error('a');
    const b = new Error('b', { cause: a });
    a.cause = b;
    expect(describeError(a).message).toBe('a: b: a: b');
  });
});
