import { describe, expect, it } from 'vitest';
import { isActionFollowUp } from './action-follow-up';

describe('isActionFollowUp', () => {
  it.each([
    ['GET', { accept: 'text/x-component' }, true],
    ['GET', { accept: 'text/x-component, */*' }, true],
    ['POST', { accept: 'text/x-component' }, false],
    ['GET', { accept: 'text/html,application/xhtml+xml' }, false],
    ['GET', { accept: '*/*', rsc: '1' }, false],
    ['GET', {}, false],
  ])('%s %j -> %s', (method, init, expected) => {
    expect(isActionFollowUp(method, new Headers(init))).toBe(expected);
  });
});
