import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('../styles/marsa.css', import.meta.url)), 'utf8');

/**
 * The CSS outside the token definitions (design/IMPLEMENTATION.md §4): the theme blocks, including the
 * landing's (`:root[data-theme] .site`), and the landing's fixed tokens in its own `.site` rule. A mask's
 * black only sets opacity, so `#000` inside a mask is left out too.
 */
function rulesOutsideTokens(): string {
  return css
    .replace(/:root[^{]*\{[^}]*\}/g, '')
    .replace(/\n\.site \{[^}]*\}/, (block) => block.replace(/--[a-z0-9-]+:[^;]*;/g, ''))
    .replace(/mask-image:[^;]*;/g, (mask) => mask.replace(/#000\b/g, ''));
}

describe('marsa.css', () => {
  it('defines every token for both themes', () => {
    const block = (theme: string) =>
      new RegExp(`:root\\[data-theme='${theme}'\\][^{]*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
    const names = (body: string) => new Set([...body.matchAll(/(--[a-z0-9-]+):/g)].map((m) => m[1]));
    const light = names(block('light'));
    const dark = names(block('dark'));
    for (const token of ['--bg', '--surface', '--text', '--muted', '--accent', '--crit', '--warn', '--ok']) {
      expect(light).toContain(token);
      expect(dark).toContain(token);
    }
  });

  it('uses colours only through tokens outside the token blocks', () => {
    const hexes = new Set(
      (rulesOutsideTokens().match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).map((h) => h.toLowerCase()),
    );
    expect([...hexes]).toEqual([]);
  });

  it('has the §4 values in both themes', () => {
    const value = (theme: string, token: string) =>
      new RegExp(`:root\\[data-theme='${theme}'\\][^{]*\\{[^}]*?${token}: ([^;]+);`).exec(css)?.[1];
    const expected: Record<string, [string, string]> = {
      '--bg': ['#f6f6f4', '#0f1012'],
      '--surface': ['#ffffff', '#16171a'],
      '--subtle': ['#f8f8f6', '#1a1b1e'],
      '--hover': ['#edede9', '#232428'],
      '--line': ['#e8e7e3', '#25262b'],
      '--line-2': ['#d9d8d3', '#323339'],
      '--text': ['#18191b', '#ededeb'],
      '--text-2': ['#3e4045', '#c9cace'],
      '--muted': ['#686b73', '#8f929a'],
      '--ink': ['#18191b', '#ededeb'],
      '--on-ink': ['#ffffff', '#121315'],
      '--accent': ['#ee6a35', '#f2753f'],
      '--accent-text': ['#b9470f', '#ff9466'],
      '--accent-tint': ['#fdf0e9', '#2b1b13'],
      '--crit': ['#b42318', '#f98a80'],
      '--crit-tint': ['#fdeeec', '#2b1716'],
      '--warn-tint': ['#fef0e6', '#2b1a10'],
      '--ok': ['#16794a', '#5fd39a'],
      '--ok-tint': ['#eaf6ef', '#13251c'],
      '--info': ['#1f5bc4', '#8fb4ff'],
      '--info-tint': ['#edf3fe', '#152034'],
      '--mark': ['#fce1d2', '#4a2a1a'],
      '--on-accent': ['#1a0e08', '#1a0e08'],
    };
    for (const [token, [light, dark]] of Object.entries(expected)) {
      expect([token, (value('light', token) ?? '').toLowerCase()]).toEqual([token, light.toLowerCase()]);
      expect([token, (value('dark', token) ?? '').toLowerCase()]).toEqual([token, dark.toLowerCase()]);
    }
  });

  it('keeps warnings amber-orange, never yellow', () => {
    expect(css).toMatch(/--warn: #b54708;/);
    expect(css).toMatch(/--warn: #ff9c5b;/);
  });
});
