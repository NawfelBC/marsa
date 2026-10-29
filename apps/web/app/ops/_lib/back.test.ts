import { describe, expect, it } from 'vitest';
import { backTo } from './back';

describe('backTo', () => {
  const back = (raw: unknown) => backTo(raw, '/ops/errors', '/ops/errors/fp');
  it('keeps a path inside the section with its query', () => {
    expect(back('/ops/errors?status=open&fp=abc')).toBe('/ops/errors?status=open&fp=abc');
    expect(back('/ops/errors/abc')).toBe('/ops/errors/abc');
  });
  it('refuses paths that leave the section once resolved', () => {
    expect(back('/ops/errors/../../app/settings')).toBe('/ops/errors/fp');
    expect(back('/ops/errorsevil')).toBe('/ops/errors/fp');
    expect(back('/ops')).toBe('/ops/errors/fp');
  });
  it('refuses other origins and non-strings', () => {
    expect(back('//evil.example/ops/errors')).toBe('/ops/errors/fp');
    expect(back('https://evil.example/ops/errors')).toBe('/ops/errors/fp');
    expect(back(null)).toBe('/ops/errors/fp');
    expect(back('/ops/errors/' + 'x'.repeat(2001))).toBe('/ops/errors/fp');
  });
});
