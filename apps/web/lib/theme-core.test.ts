import { describe, expect, it } from 'vitest';
import { isTheme, themeFor } from './theme-core';

describe('theme', () => {
  it('opens dark without a stored choice', () => {
    expect(themeFor(undefined)).toBe('dark');
  });

  it('keeps a stored choice', () => {
    expect(themeFor('dark')).toBe('dark');
    expect(themeFor('light')).toBe('light');
  });

  it('ignores a tampered cookie', () => {
    expect(themeFor('blue')).toBe('dark');
    expect(themeFor('')).toBe('dark');
    expect(isTheme('LIGHT')).toBe(false);
  });
});
