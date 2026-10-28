import { describe, expect, it } from 'vitest';
import { defaultTheme, isTheme, themeFor } from './theme-core';

describe('theme', () => {
  it.each([
    ['/', 'light'],
    ['/privacy', 'light'],
    ['/terms', 'light'],
    ['/app', 'dark'],
    ['/app/approvals', 'dark'],
    ['/ops', 'dark'],
    ['/login', 'dark'],
    ['/addin/outlook', 'dark'],
  ] as const)('%s opens %s without a stored choice', (path, theme) => {
    expect(defaultTheme(path)).toBe(theme);
    expect(themeFor(path, undefined)).toBe(theme);
  });

  it('keeps a stored choice on every route', () => {
    expect(themeFor('/', 'dark')).toBe('dark');
    expect(themeFor('/app', 'light')).toBe('light');
  });

  it('ignores a tampered cookie', () => {
    expect(themeFor('/app', 'blue')).toBe('dark');
    expect(themeFor('/', '')).toBe('light');
    expect(isTheme('LIGHT')).toBe(false);
  });
});
