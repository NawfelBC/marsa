import { describe, expect, it } from 'vitest';
import {
  checkSession,
  initials,
  lockState,
  safeNextPath,
  SESSION_IDLE_MS,
  SESSION_MAX_MS,
} from './auth-policy';

const t0 = Date.UTC(2026, 9, 27, 5, 0);

describe('checkSession', () => {
  it.each([
    ['fresh', { authTime: t0, lastSeen: t0 }, t0 + 60_000, { valid: true, touch: false }],
    ['needs a touch', { authTime: t0, lastSeen: t0 }, t0 + 6 * 60_000, { valid: true, touch: true }],
    [
      'idle just under 12 h',
      { authTime: t0, lastSeen: t0 },
      t0 + SESSION_IDLE_MS,
      { valid: true, touch: true },
    ],
    ['idle over 12 h', { authTime: t0, lastSeen: t0 }, t0 + SESSION_IDLE_MS + 1, { valid: false }],
    [
      'active but past 30 days',
      { authTime: t0, lastSeen: t0 + SESSION_MAX_MS },
      t0 + SESSION_MAX_MS + 1,
      { valid: false },
    ],
  ])('%s', (_name, times, now, expected) => {
    expect(checkSession(times, now)).toEqual(expected);
  });
});

describe('lockState', () => {
  it('locks after 5 failures until 15 minutes after the oldest', () => {
    expect(lockState(4, new Date(t0 - 60_000))).toEqual({ locked: false });
    expect(lockState(5, new Date(t0 - 60_000))).toEqual({ locked: true, until: new Date(t0 + 14 * 60_000) });
  });
});

describe('initials and safeNextPath', () => {
  it('builds initials', () => {
    expect(initials('Faisal Rahman')).toBe('FR');
    expect(initials('Khalid Al Mansoori')).toBe('KM');
    expect(initials('Reema')).toBe('R');
    expect(initials('  ')).toBe('?');
  });

  it.each([
    ['/app/approvals', '/app/approvals'],
    ['//evil.com', '/app'],
    ['/\\evil.com', '/app'],
    ['https://evil.com', '/app'],
    [null, '/app'],
  ])('%s → %s', (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });
});
