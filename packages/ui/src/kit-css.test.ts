import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (relative: string) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

describe('CSS kit', () => {
  it.each(['marsa.css', 'marsa-mobile.css'])('%s is byte-identical to design/css (B6)', (file) => {
    expect(read(`../styles/${file}`)).toBe(read(`../../../design/css/${file}`));
  });

  it('marsa-app.css uses only kit tokens for colours', () => {
    const css = read('../styles/marsa-app.css');
    const hexes = (css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).map((h) => h.toUpperCase());
    // The only literal colour allowed is the encoded --faint (#9A9EA6) in the select chevron SVG.
    expect(new Set(hexes)).toEqual(new Set());
    expect(css).toContain('%239A9EA6');
  });
});
