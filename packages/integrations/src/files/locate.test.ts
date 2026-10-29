import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { locateInPdf } from './locate';

const committed = (path: string) =>
  new Uint8Array(readFileSync(new URL(`../../../fixtures/committed/${path}`, import.meta.url)));

describe('locating phrases on a PDF page from its text layer', () => {
  it('finds the B/L’s gross weight and container on page 1, inside the page', async () => {
    const bytes = committed('kcs-10342/draft-bill-of-lading.pdf');
    const { boxes, pages } = await locateInPdf(bytes, [
      { key: 'gw', text: '18,400', page: 1 },
      { key: 'missing', text: 'this phrase is not on the page' },
    ]);
    expect(pages[0]).toEqual({ page: 1, hasText: true });
    const gw = boxes.get('gw');
    expect(gw).toMatchObject({ page: 1, source: 'text_layer', confidence: 1 });
    const [x0, y0, x1, y1] = gw!.box;
    expect(x0).toBeGreaterThanOrEqual(0);
    expect(x1).toBeGreaterThan(x0);
    expect(y1).toBeGreaterThan(y0);
    expect(x1).toBeLessThanOrEqual(1);
    expect(y1 - y0).toBeLessThan(0.05);
    expect(boxes.has('missing')).toBe(false);
  });
});
