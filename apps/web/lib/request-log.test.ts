import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const info = vi.fn();
vi.mock('./logger', () => ({ logger: () => ({ info }) }));

const { logRequest } = await import('./request-log');

const request = (headers: Record<string, string>) => ({ method: 'GET', headers: new Headers(headers) });

describe('logRequest', () => {
  it('marks only the first request after a start as the wake, and keeps tokens and IPs out', () => {
    logRequest(request({ host: 'localhost:3000', 'user-agent': 'curl/8.11.1' }), '/api/health/ready');
    logRequest(request({ host: 'localhost:3000' }), '/api/health');
    logRequest(
      request({ host: 'usemarsa.com', 'user-agent': 'Googlebot/2.1', 'x-forwarded-for': '1.2.3.4' }),
      '/',
    );
    logRequest(request({ host: 'app.usemarsa.com' }), '/invite/secret-token');

    expect(info).toHaveBeenCalledTimes(2);
    expect(info).toHaveBeenNthCalledWith(1, {
      event: 'web.request',
      method: 'GET',
      host: 'usemarsa.com',
      path: '/',
      ua: 'Googlebot/2.1',
      wake: true,
    });
    expect(info).toHaveBeenNthCalledWith(2, {
      event: 'web.request',
      method: 'GET',
      host: 'app.usemarsa.com',
      path: '/invite/[token]',
      ua: null,
    });
  });
});
