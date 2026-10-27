import { describe, expect, it } from 'vitest';
import { demoKeyMatches, demoLoginConfigured } from './demo-login-core';

const KEY = 'k3y-for-the-private-demo-link';
const demo = { appEnv: 'demo', key: KEY, password: 'demo-password' };

describe('demoLoginConfigured', () => {
  it.each([
    ['demo with key and password', demo, true],
    ['test with key and password', { ...demo, appEnv: 'test' }, true],
    ['production, whatever the env says', { ...demo, appEnv: 'production' }, false],
    ['no key (the safe default)', { ...demo, key: undefined }, false],
    ['no password', { ...demo, password: undefined }, false],
  ])('%s', (_name, config, expected) => {
    expect(demoLoginConfigured(config)).toBe(expected);
  });
});

describe('demoKeyMatches', () => {
  it.each([
    ['the key', KEY, true],
    ['a wrong key', 'not-the-key-at-all-but-long', false],
    ['a prefix of the key', KEY.slice(0, 10), false],
    ['the key with a trailing space', `${KEY} `, false],
    ['an empty string', '', false],
    ['no value', null, false],
    ['a repeated parameter', [KEY, KEY], false],
  ])('%s', (_name, given, expected) => {
    expect(demoKeyMatches(demo, given)).toBe(expected);
  });

  it('refuses the right key in production', () => {
    expect(demoKeyMatches({ ...demo, appEnv: 'production' }, KEY)).toBe(false);
  });

  it('refuses everything when no key is configured', () => {
    expect(demoKeyMatches({ ...demo, key: undefined }, '')).toBe(false);
    expect(demoKeyMatches({ ...demo, key: undefined }, 'undefined')).toBe(false);
  });
});
