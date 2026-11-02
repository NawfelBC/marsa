import { describe, expect, it } from 'vitest';
import { isTheme, savedThemeScript, themeFor } from './theme-core';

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

  it("the static marketing site's head script applies a saved choice and ignores anything else", () => {
    const run = (cookie: string) => {
      const meta = { content: '#0F1012', setAttribute: (_: string, v: string) => (meta.content = v) };
      const document = {
        cookie,
        documentElement: { dataset: { theme: 'dark' } as Record<string, string>, style: { colorScheme: '' } },
        querySelectorAll: () => [meta],
        addEventListener: () => undefined,
      };
      new Function('document', savedThemeScript())(document);
      return { theme: document.documentElement.dataset.theme, bar: meta.content };
    };
    expect(run('a=1; marsa-theme=light; b=2')).toEqual({ theme: 'light', bar: '#F2F1EE' });
    expect(run('marsa-theme=dark')).toEqual({ theme: 'dark', bar: '#0F1012' });
    expect(run('marsa-theme=blue')).toEqual({ theme: 'dark', bar: '#0F1012' });
    expect(run('xmarsa-theme=light')).toEqual({ theme: 'dark', bar: '#0F1012' });
  });
});
