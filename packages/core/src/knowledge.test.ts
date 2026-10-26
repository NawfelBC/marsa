import { describe, expect, it } from 'vitest';
import {
  ANSWER_THRESHOLD,
  CHUNK_CHARS,
  chunkText,
  MAX_CHUNKS_PER_SOURCE,
  selectPassages,
  shipmentRefIn,
  validateCitations,
} from './knowledge';

// The Knowledge Officer's rules (02 §3.13): chunks along headings with overlap, passages with the
// customer boost, the threshold, and citations checked against the passages.

describe('chunking', () => {
  it('keeps each heading with its text', () => {
    const { chunks } = chunkText(
      '# Hazardous cargo to Saudi Arabia\nDG shipments need the MSDS and a DG declaration.\n\n# Reefer pre-trip inspection\nCheck the set point before loading.',
    );
    expect(chunks.map((c) => c.heading)).toEqual([
      'Hazardous cargo to Saudi Arabia',
      'Reefer pre-trip inspection',
    ]);
    expect(chunks[0]!.text).toContain('MSDS');
    expect(chunks[1]!.text.startsWith('Reefer pre-trip inspection')).toBe(true);
  });

  it('cuts a long section with overlap, near a sentence end', () => {
    const sentence = 'The shipper sends the legalised certificate of origin before the vessel sails. ';
    const { chunks } = chunkText(`BATHA BORDER CROSSING CHECKLIST\n${sentence.repeat(120)}`);
    expect(chunks.length).toBeGreaterThan(2);
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(CHUNK_CHARS + 40);
    // The end of one chunk opens the next.
    const tail = chunks[0]!.text.slice(-200);
    expect(chunks[1]!.text).toContain(tail.slice(-60).trim().split(' ').slice(-4).join(' '));
  });

  it('caps a huge source and says so', () => {
    const { chunks, truncated } = chunkText('x '.repeat((MAX_CHUNKS_PER_SOURCE + 10) * 1_700));
    expect(chunks).toHaveLength(MAX_CHUNKS_PER_SOURCE);
    expect(truncated).toBe(true);
  });

  it('text without headings is one section', () => {
    expect(chunkText('Office hours are 08:00 to 18:00.').chunks).toEqual([
      { index: 0, heading: null, text: 'Office hours are 08:00 to 18:00.', tokens: 8 },
    ]);
  });
});

describe('passages', () => {
  const at = new Date('2026-10-01T00:00:00Z');
  const later = new Date('2026-10-20T00:00:00Z');
  it("the customer's rule outranks a slightly closer general passage; top 8 only", () => {
    const candidates = [
      { id: 'general', similarity: 0.71, organizationId: null, updatedAt: at },
      { id: 'fajr', similarity: 0.68, organizationId: 'org-fajr', updatedAt: at },
      ...Array.from({ length: 10 }, (_, i) => ({
        id: `c${i}`,
        similarity: 0.6 - i * 0.01,
        organizationId: null,
        updatedAt: at,
      })),
    ];
    const r = selectPassages(candidates, ['org-fajr']);
    expect(r.passages.map((p) => p.id).slice(0, 2)).toEqual(['fajr', 'general']);
    expect(r.passages).toHaveLength(8);
    expect(r.known).toBe(true);
  });

  it('equal scores: the newer source first (contradicting documents)', () => {
    const r = selectPassages(
      [
        { id: 'old', similarity: 0.7, organizationId: null, updatedAt: at },
        { id: 'new', similarity: 0.7, organizationId: null, updatedAt: later },
      ],
      [],
    );
    expect(r.passages.map((p) => p.id)).toEqual(['new', 'old']);
  });

  it('under the threshold nothing is known (the boost does not lift it)', () => {
    const r = selectPassages(
      [{ id: 'a', similarity: ANSWER_THRESHOLD - 0.01, organizationId: 'o', updatedAt: at }],
      ['o'],
    );
    expect(r.known).toBe(false);
  });
});

describe('citations', () => {
  it.each<[string, { grounded: boolean; citations: string[] }, ReturnType<typeof validateCitations>]>([
    ['cited passages', { grounded: true, citations: ['a', 'b', 'a'] }, { ok: true, citations: ['a', 'b'] }],
    ['not grounded', { grounded: false, citations: ['a'] }, { ok: false, reason: 'ungrounded' }],
    ['no citation', { grounded: true, citations: [] }, { ok: false, reason: 'no_citation' }],
    [
      'a citation it was not given',
      { grounded: true, citations: ['a', 'zz'] },
      { ok: false, reason: 'unknown_citation' },
    ],
  ])('%s', (_n, answer, expected) => {
    expect(validateCitations(answer, ['a', 'b', 'c'])).toEqual(expected);
  });
});

describe('live shipment questions', () => {
  it('a shipment ref goes to the shipment page', () => {
    expect(shipmentRefIn('Where is KCS-10318 now?', 'KCS')).toBe('KCS-10318');
    expect(shipmentRefIn('where is kcs 10318', 'KCS')).toBe('KCS-10318');
    expect(shipmentRefIn('What documents does Saudi need?', 'KCS')).toBeNull();
  });
});

describe('chunking: the corners', () => {
  it('a heading with no text is kept, and blank text gives nothing', () => {
    expect(chunkText('# Contacts').chunks.map((c) => c.text)).toEqual(['Contacts']);
    expect(chunkText('   \n\n').chunks).toEqual([]);
  });

  it('a long section without a sentence end is still cut', () => {
    const { chunks } = chunkText('x'.repeat(CHUNK_CHARS * 2 + 10));
    expect(chunks.length).toBeGreaterThanOrEqual(3);
  });
});
