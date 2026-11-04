import manifest from '../public/screens/manifest.json';

// What scripts/capture.mjs records for every screenshot: the page size in CSS pixels, the device
// scale factor, and the boxes (CSS pixels, page coordinates) of the elements a scene zooms to.
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  /** The element's text, for the launch video's shots (a figure quoted exactly as the screen shows it). */
  text?: string;
}

export interface Shot {
  file: string;
  width: number;
  height: number;
  dpr: number;
  boxes: Record<string, Box>;
}

export type Format = 'landscape' | 'portrait';

const shots = manifest as unknown as Record<'desktop' | 'phone', Record<string, Shot>>;

/** Landscape uses the 1440 px desktop captures; portrait the app's own 390 px phone layout. */
export function shot(format: Format, name: string): Shot {
  const set = shots[format === 'landscape' ? 'desktop' : 'phone'];
  const found = set[name];
  if (!found) throw new Error(`No ${format} capture named "${name}" in public/screens/manifest.json`);
  return found;
}

/** A capture of the 390 px phone layout, whatever the output format (for phone-sized columns). */
export function phoneShot(name: string): Shot {
  const found = shots.phone[name];
  if (!found) throw new Error(`No phone capture named "${name}" in public/screens/manifest.json`);
  return found;
}

/** `b` clipped to `within` (a table row wider than its card, for instance). */
export function clip(b: Box, within: Box): Box {
  const x = Math.max(b.x, within.x);
  const y = Math.max(b.y, within.y);
  return {
    x,
    y,
    w: Math.min(b.x + b.w, within.x + within.w) - x,
    h: Math.min(b.y + b.h, within.y + within.h) - y,
  };
}

export function box(s: Shot, name: string): Box {
  const found = s.boxes[name];
  if (!found) throw new Error(`Capture ${s.file} has no box "${name}"`);
  return found;
}

/** The smallest box containing all of the given boxes. */
export function union(...boxes: Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  const r = Math.max(...boxes.map((b) => b.x + b.w));
  const bottom = Math.max(...boxes.map((b) => b.y + b.h));
  return { x, y, w: r - x, h: bottom - y };
}
