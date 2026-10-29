import type { FieldBox } from '@marsa/core/xray';
import { getDocumentProxy } from 'unpdf';

// Where a phrase sits on a PDF page, from the PDF's own text layer (FEATURES-WOW §3): exact and free, so
// it is the first way the Documentation Officer locates a field, and the ground truth of the model's
// locate eval. A page without a text layer (a scan) finds nothing here; the model is asked for those.

interface TextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

export interface PageText {
  page: number;
  hasText: boolean;
}

/**
 * Boxes for each needle (a quote from the evidence), searched on its page first, then on every page.
 * Returns the boxes found and which pages have a text layer.
 */
export async function locateInPdf(
  bytes: Uint8Array,
  needles: Array<{ key: string; text: string; page?: number | null }>,
  /** The document's pages within the file: a combined PDF's other documents are never searched. */
  range?: { start: number; end: number },
): Promise<{ boxes: Map<string, FieldBox>; pages: PageText[] }> {
  const doc = await getDocumentProxy(new Uint8Array(bytes));
  const pages: Array<{
    page: number;
    upright: boolean;
    items: Array<{ text: string; start: number; box: FieldBox['box'] }>;
    joined: string;
  }> = [];
  const first = Math.max(1, range?.start ?? 1);
  const last = Math.min(doc.numPages, range?.end ?? doc.numPages);
  for (let p = first; p <= last; p++) {
    const page = await doc.getPage(p);
    // The page as it is shown (its own /Rotate applied), the way the viewer renders it.
    const view = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const items: Array<{ text: string; start: number; box: FieldBox['box'] }> = [];
    let joined = '';
    for (const raw of content.items as unknown as TextItem[]) {
      if (typeof raw.str !== 'string' || raw.str.length === 0) continue;
      const [, , , d = 0, e = 0, f = 0] = raw.transform;
      const h = Math.abs(raw.height || d) || 10;
      // The item's rectangle in PDF space (descender included), through the viewport to the shown page,
      // top-left based and normalised.
      const [ax, ay] = view.convertToViewportPoint(e, f - h * 0.25) as [number, number];
      const [bx, by] = view.convertToViewportPoint(e + raw.width, f + h) as [number, number];
      const x0 = Math.min(ax, bx) / view.width;
      const x1 = Math.max(ax, bx) / view.width;
      const y0 = Math.min(ay, by) / view.height;
      const y1 = Math.max(ay, by) / view.height;
      if (joined) joined += ' ';
      items.push({ text: raw.str, start: joined.length, box: [x0, y0, x1, y1] });
      joined += raw.str;
    }
    pages.push({ page: p, upright: view.rotation % 360 === 0, items, joined });
  }
  const boxes = new Map<string, FieldBox>();
  for (const n of needles) {
    const want = norm(n.text);
    if (!want) continue;
    const order = [...pages].sort((a, b) => Number(b.page === n.page) - Number(a.page === n.page));
    for (const pg of order) {
      // Search on a whitespace-normalised copy, mapping positions back to the items.
      const at = norm(pg.joined).indexOf(want);
      if (at < 0) continue;
      const map: number[] = [];
      let prevSpace = true;
      for (let i = 0; i < pg.joined.length; i++) {
        const c = pg.joined[i]!;
        const space = /\s/.test(c);
        if (space && prevSpace) continue;
        map.push(i);
        prevSpace = space;
      }
      const from = map[at] ?? 0;
      const to = map[Math.min(at + want.length - 1, map.length - 1)] ?? from;
      const hit = pg.items.filter((it) => it.start <= to && it.start + it.text.length > from);
      if (hit.length === 0) continue;
      const clamp = (v: number) => Math.max(0, Math.min(1, v));
      // Within a single item, keep only the matched characters' share of its width.
      const first = hit[0]!;
      const last = hit.at(-1)!;
      const share = (it: (typeof hit)[number], pos: number) => (pos - it.start) / Math.max(it.text.length, 1);
      // On a turned page the text runs along y: the whole items are kept rather than a wrong slice.
      const x0 = pg.upright
        ? first.box[0] + (first.box[2] - first.box[0]) * Math.max(0, share(first, from))
        : Math.min(...hit.map((h) => h.box[0]));
      const x1 = pg.upright
        ? last.box[0] + (last.box[2] - last.box[0]) * Math.min(1, share(last, to + 1))
        : Math.max(...hit.map((h) => h.box[2]));
      boxes.set(n.key, {
        page: pg.page,
        box: [
          clamp(Math.min(x0, ...hit.slice(1).map((h) => h.box[0]))),
          clamp(Math.min(...hit.map((h) => h.box[1]))),
          clamp(Math.max(x1, ...hit.slice(0, -1).map((h) => h.box[2]))),
          clamp(Math.max(...hit.map((h) => h.box[3]))),
        ],
        source: 'text_layer',
        confidence: 1,
      });
      break;
    }
  }
  return { boxes, pages: pages.map((p) => ({ page: p.page, hasText: p.items.length > 0 })) };
}
