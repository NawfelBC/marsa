import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('../styles/marsa.css', import.meta.url)), 'utf8');

/** The CSS outside the two token blocks (design/IMPLEMENTATION.md §4). */
function rulesOutsideTokens(): string {
  return css.replace(/:root[^{]*\{[^}]*\}/g, '');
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
    // The count badge's text on --accent is fixed in both themes (§4), and a switch knob is always white.
    expect([...hexes].sort()).toEqual(['#1a0e08', '#ffffff']);
  });

  it('keeps warnings amber-orange, never yellow', () => {
    expect(css).toMatch(/--warn: #b54708;/);
    expect(css).toMatch(/--warn: #ff9c5b;/);
  });
});
