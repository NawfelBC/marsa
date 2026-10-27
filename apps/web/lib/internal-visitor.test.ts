import { describe, expect, it } from 'vitest';
import { INTERNAL_STORAGE_KEY, resolveInternalVisitor, withoutInternalParam } from './internal-visitor';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

const throwing = {
  getItem: () => {
    throw new Error('blocked');
  },
  setItem: () => {
    throw new Error('blocked');
  },
  removeItem: () => {
    throw new Error('blocked');
  },
};

describe('resolveInternalVisitor', () => {
  it.each([
    ['a real visitor', '', {}, false],
    ['?internal=1 marks the browser', '?internal=1', {}, true],
    ['a marked browser stays marked', '?utm_source=x', { [INTERNAL_STORAGE_KEY]: '1' }, true],
    ['?internal=0 clears the mark', '?internal=0', { [INTERNAL_STORAGE_KEY]: '1' }, false],
    ['any other value changes nothing', '?internal=yes', {}, false],
  ] as const)('%s', (_label, search, initial, expected) => {
    const storage = memoryStorage(initial);
    expect(resolveInternalVisitor(search, storage)).toBe(expected);
  });

  it('keeps and clears the flag in storage', () => {
    const storage = memoryStorage();
    resolveInternalVisitor('?internal=1', storage);
    expect(storage.data.get(INTERNAL_STORAGE_KEY)).toBe('1');
    expect(resolveInternalVisitor('', storage)).toBe(true);
    resolveInternalVisitor('?internal=0', storage);
    expect(storage.data.has(INTERNAL_STORAGE_KEY)).toBe(false);
  });

  it('with blocked or missing storage, only the marking visit counts', () => {
    expect(resolveInternalVisitor('?internal=1', throwing)).toBe(true);
    expect(resolveInternalVisitor('', throwing)).toBe(false);
    expect(resolveInternalVisitor('?internal=1', null)).toBe(true);
    expect(resolveInternalVisitor('', null)).toBe(false);
  });
});

describe('withoutInternalParam', () => {
  it('drops the marker and keeps the rest', () => {
    expect(withoutInternalParam('https://usemarsa.com/?internal=1&utm_source=x#crew')).toBe(
      'https://usemarsa.com/?utm_source=x#crew',
    );
    expect(withoutInternalParam('https://usemarsa.com/privacy?internal=0')).toBe(
      'https://usemarsa.com/privacy',
    );
  });

  it('leaves other URLs alone', () => {
    expect(withoutInternalParam('https://usemarsa.com/?utm_source=x')).toBeNull();
  });
});
