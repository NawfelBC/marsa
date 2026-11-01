import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('./server', () => ({ db: vi.fn(), logger: vi.fn() }));
const recordErrorEvent = vi.fn(async () => {});
vi.mock('@marsa/db', () => ({ asSystem: vi.fn(), recordErrorEvent, recordRequest: vi.fn() }));
const { controlFlowStatus, logError, shouldLog } = await import('./observe');
const { loggablePath } = await import('./loggable-path');

describe('logError', () => {
  it('records an error once even when Next reports it again, with a fingerprint', async () => {
    const err = new TypeError('Cannot read properties of undefined');
    expect(await logError(err, 'action', { path: '/app' }, 'trace-1')).toBe(true);
    expect(await logError(err, 'request.render', {}, 'trace-1')).toBe(false);
    expect(recordErrorEvent).toHaveBeenCalledTimes(1);
    expect(recordErrorEvent.mock.calls[0]).toMatchObject([
      undefined,
      {
        service: 'web',
        kind: 'action',
        traceId: 'trace-1',
        message: 'TypeError: Cannot read properties of undefined',
        fingerprint: expect.stringMatching(/^[0-9a-f]{16}$/),
      },
    ]);
  });

  it('records thrown non-errors', async () => {
    expect(await logError('plain failure', 'route', {}, null)).toBe(true);
    expect(await logError('plain failure', 'route', {}, null)).toBe(true);
  });
});

describe('controlFlowStatus', () => {
  it.each([
    [{ digest: 'NEXT_REDIRECT;replace;/app;307;' }, 303],
    [{ digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }, 404],
    [{ digest: 'NEXT_HTTP_ERROR_FALLBACK;403' }, 403],
    [{ digest: '1234567' }, null],
    [new Error('boom'), null],
    ['string', null],
    [null, null],
  ])('%j → %s', (err, status) => expect(controlFlowStatus(err)).toBe(status));
});

describe('shouldLog (mutating requests and failures)', () => {
  it.each([
    ['POST', 200, true],
    ['DELETE', 204, true],
    ['GET', 200, false],
    ['GET', 303, false],
    ['GET', 404, false],
    ['GET', 500, true],
    ['HEAD', 503, true],
  ] as const)('%s %d → %s', (method, status, expected) => expect(shouldLog(method, status)).toBe(expected));
});

describe('loggablePath', () => {
  it.each([
    ['/login/reset/3q2-Yz_abc', '/login/reset/[token]'],
    ['/invite/AbC123-_x', '/invite/[token]'],
    ['/invite/AbC123/', '/invite/[token]'],
    ['/app/quotes/Q-1194', '/app/quotes/Q-1194'],
    ['/login', '/login'],
  ])('%s → %s', (path, logged) => expect(loggablePath(path)).toBe(logged));
});
