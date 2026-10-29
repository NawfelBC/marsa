import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { rotateBox } from '@marsa/core/xray';
import { degrees, PDFDocument } from 'pdf-lib';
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

  it('a page turned with /Rotate 90 gives the box on the page as shown (the viewer shows it turned)', async () => {
    const bytes = committed('kcs-10342/packing-list.pdf');
    const doc = await PDFDocument.load(bytes);
    doc.getPage(0).setRotation(degrees(90));
    const turned = new Uint8Array(await doc.save());
    const needle = [{ key: 'gw', text: 'GROSS WEIGHT: 18,040 KGS', page: 1 }];
    const upright = (await locateInPdf(bytes, needle)).boxes.get('gw')!.box;
    const shown = (await locateInPdf(turned, needle)).boxes.get('gw')!.box;
    const expected = rotateBox(upright, 90);
    shown.forEach((v, i) => expect(v).toBeCloseTo(expected[i]!, 2));
  });

  it('searches only the document’s own pages of a combined file', async () => {
    // documents.pdf: draft B/L (1), packing list (2), invoice (3).
    const bytes = committed('kcs-10342/documents.pdf');
    const needle = [{ key: 'gw', text: 'GROSS WEIGHT: 18,040 KGS', page: null }];
    expect((await locateInPdf(bytes, needle, { start: 2, end: 2 })).boxes.get('gw')?.page).toBe(2);
    expect((await locateInPdf(bytes, needle, { start: 1, end: 1 })).boxes.has('gw')).toBe(false);
  });
});
