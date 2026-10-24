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
    // rgba() literals must be kit colours at an opacity: accent, warn, or the black backdrop.
    const rgbas = [...css.matchAll(/rgba\((\d+),\s*(\d+),\s*(\d+),/g)].map((m) => `${m[1]},${m[2]},${m[3]}`);
    expect(rgbas.length).toBeGreaterThan(0);
    for (const rgb of rgbas) expect(['242,107,58', '235,190,82', '0,0,0']).toContain(rgb);
  });
});
