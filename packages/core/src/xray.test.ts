import { describe, expect, it } from 'vitest';
import { evidenceQuotes, fromModelBox, iou, mismatchText, rotateBox, swappedDigits } from './xray';

describe('field boxes', () => {
  it('IoU: same box 1, disjoint 0, half overlap 1/3', () => {
    expect(iou([0.1, 0.1, 0.3, 0.2], [0.1, 0.1, 0.3, 0.2])).toBe(1);
    expect(iou([0, 0, 0.1, 0.1], [0.5, 0.5, 0.6, 0.6])).toBe(0);
    expect(iou([0, 0, 0.2, 0.1], [0.1, 0, 0.3, 0.1])).toBeCloseTo(1 / 3);
  });

  it('reads Gemini’s [ymin, xmin, ymax, xmax] on 0–1000; refuses non-boxes', () => {
    expect(fromModelBox([100, 200, 150, 400])).toEqual([0.2, 0.1, 0.4, 0.15]);
    expect(fromModelBox([150, 200, 100, 400])).toBeNull();
    expect(fromModelBox([0, 0, 1200, 10])).toBeNull();
    expect(fromModelBox([1, 2, 3])).toBeNull();
  });

  it('turns a sideways scan’s box upright', () => {
    const b: [number, number, number, number] = [0.1, 0.2, 0.3, 0.25];
    expect(rotateBox(b, 0)).toEqual(b);
    const r180 = rotateBox(b, 180);
    expect(r180[0]).toBeCloseTo(0.7);
    expect(r180[1]).toBeCloseTo(0.75);
    rotateBox(rotateBox(b, 90), 270).forEach((v, i) => expect(v).toBeCloseTo(b[i]!));
  });
});

describe('evidenceQuotes', () => {
  it('collects each quoted field once, with its page, skipping empty values and missing quotes', () => {
    const extracted = {
      blNumber: { value: 'KCS10342', confidence: 0.95, source: { page: 1, quote: 'B/L No. KCS10342' } },
      grossWeightKg: { value: 18400, confidence: 0.9, source: { page: 2, quote: '18,400 KGS' } },
      consignee: { value: null, confidence: 0, source: { page: 1, quote: 'n/a' } },
      shipper: { value: 'Ningbo Co', confidence: 0.9, source: null },
      containers: [
        { number: { value: 'MSCU1234565', confidence: 0.9, source: { quote: 'MSCU1234565' } } },
        { number: { value: 'MSCU1234565', confidence: 0.9, source: { page: 1, quote: 'MSCU1234565' } } },
      ],
    };
    expect(evidenceQuotes(extracted)).toEqual([
      { quote: 'B/L No. KCS10342', page: 1 },
      { quote: '18,400 KGS', page: 2 },
      { quote: 'MSCU1234565', page: null },
    ]);
  });

  it('is empty for nothing extracted', () => {
    expect(evidenceQuotes(null)).toEqual([]);
    expect(evidenceQuotes({})).toEqual([]);
  });
});

describe('mismatch words', () => {
  it('names the two swapped digits, smallest first, and nothing for other differences', () => {
    expect(swappedDigits('18,400 kg', '18,040 kg')).toEqual(['0', '4']);
    expect(swappedDigits('7306.30', '7360.30')).toEqual(['0', '6']);
    expect(swappedDigits('18,400', '18,401')).toBeNull();
    expect(swappedDigits('18,400', '1,840')).toBeNull();
    expect(swappedDigits('12,345', '21,354')).toBeNull();
  });

  it('drops a unit both readings share, keeps it otherwise', () => {
    expect(mismatchText('18,400 kg', '18,040 kg')).toBe('18,400 ≠ 18,040');
    expect(mismatchText('42 bundles', '40 pallets')).toBe('42 bundles ≠ 40 pallets');
    expect(mismatchText('Mundra', 'Nhava Sheva')).toBe('Mundra ≠ Nhava Sheva');
  });
});
