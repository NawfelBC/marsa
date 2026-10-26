// The Knowledge Officer's rules (02 §3.13), all code: documents cut into overlapping chunks along
// their headings, the passages an answer may use (top 8, a mentioned customer's rules first), the
// "I don't know" threshold, and the check that every citation points at a passage it was given.

/** About 800 tokens a chunk with 100 of overlap (02 §3.13), counted as ~4 characters a token. */
export const CHUNK_CHARS = 3_200;
export const OVERLAP_CHARS = 400;
/** A source over this many chunks is cut there, with a warning (02 §3.13 edge case). */
export const MAX_CHUNKS_PER_SOURCE = 2_000;
export const RETRIEVE_TOP = 8;
/** Below this best similarity the answer model is not called: "I don't know" (02 §3.13 step 3). */
export const ANSWER_THRESHOLD = 0.55;
/** A chunk of the customer the question names ranks this much higher (02 §3.13 step 2). */
export const CUSTOMER_BOOST = 0.05;

export interface Chunk {
  index: number;
  /** The heading the chunk sits under, for the citation chip ("Hazardous cargo to Saudi Arabia"). */
  heading: string | null;
  text: string;
  tokens: number;
}

const HEADING = /^(#{1,6}\s+.+|\d+(\.\d+)*[.)]?\s+[A-Z؀-ۿ].{2,80}|[A-Z][A-Z0-9 ,&/'-]{3,80})$/;

/** Rough token count (4 characters a token), enough for chunk sizes and budgets. */
export const tokensOf = (text: string) => Math.ceil(text.length / 4);

/** Sections by heading line; text before the first heading is its own section. */
function sections(text: string): Array<{ heading: string | null; body: string }> {
  const out: Array<{ heading: string | null; body: string }> = [];
  let current: { heading: string | null; lines: string[] } = { heading: null, lines: [] };
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    if (line.trim() && HEADING.test(line.trim()) && line.trim().length <= 90) {
      if (current.lines.join('').trim())
        out.push({ heading: current.heading, body: current.lines.join('\n').trim() });
      current = { heading: line.trim().replace(/^#+\s*/, ''), lines: [] };
    } else current.lines.push(line);
  }
  if (current.lines.join('').trim() || current.heading)
    out.push({ heading: current.heading, body: current.lines.join('\n').trim() });
  return out;
}

/** Splits a long section on paragraph, then sentence, boundaries, with the overlap carried over. */
function pieces(body: string): string[] {
  if (body.length <= CHUNK_CHARS) return [body];
  const out: string[] = [];
  let start = 0;
  while (start < body.length) {
    let end = Math.min(body.length, start + CHUNK_CHARS);
    if (end < body.length) {
      const window = body.slice(start, end);
      const cut = Math.max(window.lastIndexOf('\n\n'), window.lastIndexOf('. '), window.lastIndexOf('。'));
      if (cut > CHUNK_CHARS / 2) end = start + cut + 1;
    }
    out.push(body.slice(start, end).trim());
    if (end >= body.length) break;
    start = Math.max(end - OVERLAP_CHARS, start + 1);
  }
  return out.filter(Boolean);
}

/** A document as chunks (02 §3.13 ingest): headings kept with their text, long sections overlapped. */
export function chunkText(text: string): { chunks: Chunk[]; truncated: boolean } {
  const all = sections(text).flatMap((s) =>
    pieces(s.body || s.heading || '').map((p) => ({
      heading: s.heading,
      text: s.heading && p !== s.heading ? `${s.heading}\n${p}` : p,
    })),
  );
  const kept = all.slice(0, MAX_CHUNKS_PER_SOURCE);
  return {
    chunks: kept.map((c, index) => ({ index, heading: c.heading, text: c.text, tokens: tokensOf(c.text) })),
    truncated: all.length > MAX_CHUNKS_PER_SOURCE,
  };
}

export interface Candidate {
  id: string;
  similarity: number;
  organizationId: string | null;
  /** When the source was last changed: the newer of two contradicting sources is preferred. */
  updatedAt: Date;
}

/**
 * The passages an answer may use (02 §3.13 step 2): a named customer's chunks boosted, then the top 8.
 * `known` is false when even the best is under the threshold: no answer model call.
 */
export function selectPassages<T extends Candidate>(
  candidates: T[],
  mentionedOrganizationIds: string[],
): { passages: Array<T & { score: number }>; known: boolean } {
  const scored = candidates
    .map((c) => ({
      ...c,
      score:
        c.similarity +
        (c.organizationId && mentionedOrganizationIds.includes(c.organizationId) ? CUSTOMER_BOOST : 0),
    }))
    .sort((a, b) => b.score - a.score || b.updatedAt.getTime() - a.updatedAt.getTime());
  const passages = scored.slice(0, RETRIEVE_TOP);
  const best = Math.max(0, ...candidates.map((c) => c.similarity));
  return { passages, known: best >= ANSWER_THRESHOLD };
}

export type CitationVerdict =
  | { ok: true; citations: string[] }
  | { ok: false; reason: 'ungrounded' | 'no_citation' | 'unknown_citation' };

/**
 * An answer stands only if it is grounded, cites at least one passage, and every citation was among the
 * passages given (02 §3.13 step 5); otherwise the reply is "I couldn't find this".
 */
export function validateCitations(
  answer: { grounded: boolean; citations: string[] },
  passageIds: string[],
): CitationVerdict {
  if (!answer.grounded) return { ok: false, reason: 'ungrounded' };
  const cited = [...new Set(answer.citations)];
  if (cited.length === 0) return { ok: false, reason: 'no_citation' };
  if (cited.some((c) => !passageIds.includes(c))) return { ok: false, reason: 'unknown_citation' };
  return { ok: true, citations: cited };
}

/** A shipment ref in a question is answered from the shipment page, not from documents (02 §3.13 edge case). */
export function shipmentRefIn(question: string, refPrefix: string): string | null {
  const m = new RegExp(`\\b${refPrefix.replace(/[^A-Za-z0-9]/g, '')}[-\\s]?(\\d{4,6})\\b`, 'i').exec(
    question,
  );
  return m ? `${refPrefix.toUpperCase()}-${m[1]}` : null;
}
