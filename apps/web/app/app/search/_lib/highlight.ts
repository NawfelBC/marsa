// Which parts of a result to mark for what was typed: words matched at their start only ("al" marks
// "Al Majid", not "Jebel Ali" or "approval"), and neighbouring matches joined across the spaces or
// dashes between them, so "al majid" marks "Al Majid" as one piece. When one piece holds every typed
// word, only such pieces are marked: "al noor" marks "Al Noor", not also the "Al" of "Jebel Ali".

const SEPARATORS = /^[\s\-_/.,·]*$/;

export function queryWords(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[\s\-_/.,]+/)
    .filter(Boolean);
}

const isWordChar = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);

/** Half-open [start, end) ranges of `text` to mark, sorted and merged. */
export function matchRanges(text: string, query: string): Array<[number, number]> {
  const words = queryWords(query);
  if (words.length === 0) return [];
  const lower = text.toLowerCase();
  const found: Array<[number, number]> = [];
  for (const w of words) {
    for (let at = lower.indexOf(w); at >= 0; at = lower.indexOf(w, at + 1)) {
      if (!isWordChar(lower[at - 1])) found.push([at, at + w.length]);
    }
  }
  found.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged: Array<[number, number]> = [];
  for (const [start, end] of found) {
    const last = merged[merged.length - 1];
    if (last && (start <= last[1] || SEPARATORS.test(text.slice(last[1], start)))) {
      last[1] = Math.max(last[1], end);
    } else merged.push([start, end]);
  }
  if (words.length < 2) return merged;
  const whole = merged.filter(([start, end]) => {
    const piece = text.slice(start, end).toLowerCase();
    return words.every((w) => piece.includes(w));
  });
  return whole.length > 0 ? whole : merged;
}
