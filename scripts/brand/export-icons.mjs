// Renders the Marsa logo ("Breakwater", docs/08-design-system.md §12) into the static files that cannot
// use the React components in packages/ui/src/logo.tsx: favicons and app icons (picked up by Next's App
// Router file conventions), the PWA and Outlook add-in icons, the WhatsApp avatar, outlined SVGs for decks
// and email signatures, and the Open Graph image. Text is converted to outlines with HarfBuzz from the
// app's own font files, so every file renders the same without the fonts installed.
// Run: pnpm brand:icons
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import * as hb from 'harfbuzzjs';
import sharp from 'sharp';
import woff2 from 'wawoff2';

const root = new URL('../../', import.meta.url).pathname;
const appDir = `${root}apps/web/app/`;
const brandDir = `${root}apps/web/public/brand/`;
mkdirSync(brandDir, { recursive: true });

const INK = '#18191B';
const WHITE = '#FFFFFF';
const ACCENT = '#EE6A35';
const DARK_TEXT = '#EDEDEB'; // --text in the dark theme
const LINE_LIGHT = '#D9D8D3'; // --line-2, light
const LINE_DARK = '#323339'; // --line-2, dark

// The master mark on its 48 × 48 grid. Never change this geometry (the opening faces lower right).
const WALL = 'M28.45 36.22A13 13 0 1 1 37 24';
const mark = (wall) =>
  `<path d="${WALL}" stroke="${wall}" stroke-width="5" stroke-linecap="round" fill="none"/>` +
  `<circle cx="24" cy="24" r="4" fill="${ACCENT}"/>`;

/** The mark scaled into a square of `box` px whose top-left corner is at (x, y). */
const markAt = (x, y, box, wall) =>
  `<g transform="translate(${r(x)} ${r(y)}) scale(${r(box / 48, 5)})">${mark(wall)}</g>`;

const r = (n, digits = 2) => Number(n.toFixed(digits));
const svg = (w, h, body, px = null) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${r(w)} ${r(h)}"${
    px ? ` width="${px[0]}" height="${px[1]}"` : ''
  }>${body}</svg>\n`;

/** The app-icon tile: the mark at 2/3 of a dark square, rounded (radius 0.23) unless `square`. */
const tile = (size, { square = false, markShare = 2 / 3 } = {}) => {
  const box = size * markShare;
  const bg = square
    ? `<rect width="${size}" height="${size}" fill="${INK}"/>`
    : `<rect width="${size}" height="${size}" rx="${r(size * 0.23)}" fill="${INK}"/>`;
  return svg(size, size, bg + markAt((size - box) / 2, (size - box) / 2, box, WHITE), [size, size]);
};

// ---- Text to outlines ---------------------------------------------------------------------------------

async function loadFont(file, variations = []) {
  const ttf = await woff2.decompress(readFileSync(`${appDir}fonts/${file}`));
  const face = new hb.Face(new hb.Blob(ttf));
  const font = new hb.Font(face);
  if (variations.length) font.setVariations(variations.map((v) => hb.Variation.fromString(v)));
  return { font, upem: face.upem };
}

/** Moves HarfBuzz's glyph path (font units, y up) to (x, baseline) at `scale` px per unit, y down. */
function placePath(d, x, baseline, scale) {
  return d.replace(/([MLQCZ])([^MLQCZ]*)/g, (_, cmd, args) => {
    const n = args.split(/[ ,]+/).filter(Boolean).map(Number);
    const out = [];
    for (let i = 0; i < n.length; i += 2)
      out.push(`${r(x + n[i] * scale)} ${r(baseline - n[i + 1] * scale)}`);
    return cmd + out.join(' ');
  });
}

/**
 * One line of text as a single outlined path. `tracking` is CSS letter-spacing in em (added after every
 * glyph but the last). Returns the path, the advance width and the ink's top and bottom.
 */
function textRun({ font, upem }, text, size, { x = 0, baseline = 0, tracking = 0 } = {}) {
  const buffer = new hb.Buffer();
  buffer.addText(text);
  buffer.guessSegmentProperties();
  hb.shape(font, buffer);
  const scale = size / upem;
  const infos = buffer.getGlyphInfos();
  const positions = buffer.getGlyphPositions();
  let pen = x;
  let top = Infinity;
  let bottom = -Infinity;
  const parts = [];
  infos.forEach((g, i) => {
    const p = positions[i];
    parts.push(
      placePath(font.glyphToPath(g.codepoint), pen + p.xOffset * scale, baseline - p.yOffset * scale, scale),
    );
    const e = font.glyphExtents(g.codepoint);
    if (e && e.height !== 0) {
      top = Math.min(top, baseline - e.yBearing * scale);
      bottom = Math.max(bottom, baseline - (e.yBearing + e.height) * scale);
    }
    pen += p.xAdvance * scale + (i < infos.length - 1 ? tracking * size : 0);
  });
  return { d: parts.join(''), width: pen - x, top, bottom };
}

const geist600 = await loadFont('geist-wght.woff2', ['wght=600']);
const geist700 = await loadFont('geist-wght.woff2', ['wght=700']);
const geist400 = await loadFont('geist-wght.woff2', ['wght=400']);
const plexArabic = await loadFont('ibm-plex-sans-arabic-600-arabic.woff2');
const X_HEIGHT = 0.53; // Geist's x-height in em: the lowercase wordmark is centred on it

/**
 * The lockup at font size `f` drawn from (x, y): mark f × f, gap 0.27f, `marsa` in Geist 600 centred on
 * its x-height; bilingual adds a divider 0.85f tall and مرسى at 0.85f, centred on its ink.
 */
function lockup(f, { x = 0, y = 0, wall, line, bilingual = false }) {
  const gap = f * 0.27;
  const mid = y + f / 2;
  const word = textRun(geist600, 'marsa', f, {
    x: x + f + gap,
    baseline: mid + (X_HEIGHT * f) / 2,
    tracking: f >= 32 ? -0.05 : -0.04,
  });
  let body = markAt(x, y, f, wall) + `<path d="${word.d}" fill="${wall}"/>`;
  let right = x + f + gap + word.width;
  let top = Math.min(y, word.top);
  let bottom = Math.max(y + f, word.bottom);
  if (bilingual) {
    const dividerH = f * 0.85;
    body += `<rect x="${r(right + gap)}" y="${r(mid - dividerH / 2)}" width="1" height="${r(dividerH)}" fill="${line}"/>`;
    const probe = textRun(plexArabic, 'مرسى', f * 0.85);
    const shift = mid - (probe.top + probe.bottom) / 2;
    const arabic = textRun(plexArabic, 'مرسى', f * 0.85, { x: right + gap + 1 + gap, baseline: shift });
    body += `<path d="${arabic.d}" fill="${wall}"/>`;
    right = right + gap + 1 + gap + arabic.width;
    top = Math.min(top, arabic.top);
    bottom = Math.max(bottom, arabic.bottom);
  }
  return { body, width: right - x, top, bottom };
}

function lockupSvg(options) {
  const f = 48;
  const l = lockup(f, options);
  const top = Math.min(0, Math.floor(l.top));
  const bottom = Math.max(f, Math.ceil(l.bottom));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 ${top} ${Math.ceil(l.width)} ${bottom - top}">${l.body}</svg>\n`;
}

// ---- Files --------------------------------------------------------------------------------------------

const png = (svgText, file) => sharp(Buffer.from(svgText)).png({ compressionLevel: 9 }).toFile(file);
const pngBuffer = (svgText) => sharp(Buffer.from(svgText)).png({ compressionLevel: 9 }).toBuffer();

/** An .ico holding PNG images (supported by every current browser). */
function ico(images) {
  const header = Buffer.alloc(6 + images.length * 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, data }, i) => {
    const at = 6 + i * 16;
    header.writeUInt8(size % 256, at);
    header.writeUInt8(size % 256, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(data.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map((i) => i.data)]);
}

// Browser tab: the master mark, its wall following the tab's colour scheme.
writeFileSync(
  `${appDir}icon.svg`,
  svg(
    48,
    48,
    `<style>path{stroke:${INK}}@media (prefers-color-scheme:dark){path{stroke:${DARK_TEXT}}}</style>${mark(INK)}`,
  ).replace(` stroke="${INK}"`, ''),
);
const markPng = (px) => pngBuffer(svg(48, 48, mark(INK), [px, px]));
writeFileSync(
  `${appDir}favicon.ico`,
  ico([
    { size: 16, data: await markPng(16) },
    { size: 32, data: await markPng(32) },
  ]),
);
// iOS rounds the corners itself.
await png(tile(180, { square: true }), `${appDir}apple-icon.png`);

await png(tile(192), `${brandDir}icon-192.png`);
await png(tile(512), `${brandDir}icon-512.png`);
// Maskable: full bleed, the ring well inside the central 80% safe zone.
await png(tile(512, { square: true }), `${brandDir}icon-512-maskable.png`);
// WhatsApp crops to a circle; the round mark sits inside it at 60% of the width.
await png(tile(640, { square: true, markShare: 0.6 }), `${brandDir}whatsapp-avatar-640.png`);
// The Outlook add-in manifest (apps/web/app/addin/_lib/manifest.ts) and the offline page.
for (const size of [16, 32, 64, 80, 128]) await png(tile(size), `${brandDir}icon-${size}.png`);

// Vector files for decks, the one-pager and email signatures.
writeFileSync(`${brandDir}marsa-mark.svg`, svg(48, 48, mark(INK)));
writeFileSync(`${brandDir}marsa-mark-white.svg`, svg(48, 48, mark(WHITE)));
writeFileSync(`${brandDir}marsa-tile.svg`, tile(96).replace(' width="96" height="96"', ''));
writeFileSync(`${brandDir}marsa-logo.svg`, lockupSvg({ wall: INK }));
writeFileSync(`${brandDir}marsa-logo-white.svg`, lockupSvg({ wall: WHITE }));
writeFileSync(
  `${brandDir}marsa-logo-bilingual.svg`,
  lockupSvg({ wall: INK, line: LINE_LIGHT, bilingual: true }),
);
writeFileSync(
  `${brandDir}marsa-logo-bilingual-white.svg`,
  lockupSvg({ wall: WHITE, line: LINE_DARK, bilingual: true }),
);

// The Open Graph image (02 §2.18): the bilingual logo, the headline and the data line on the landing
// page's dark background, as before; only the logo changed.
{
  const W = 1200;
  const H = 630;
  const pad = 80;
  const bg = '#16171A';
  const logo = lockup(40, { x: pad, y: pad, wall: '#F3F2EF', line: '#3A3B40', bilingual: true });
  // The headline wraps within 1000 px like the old HTML layout did.
  const words = 'Send quotes in minutes. Catch costly mistakes before they happen.'.split(' ');
  const lines = [];
  for (const word of words) {
    const next = lines.length ? `${lines.at(-1)} ${word}` : word;
    if (lines.length && textRun(geist700, next, 60, { tracking: -0.03 }).width <= 1000)
      lines[lines.length - 1] = next;
    else lines.push(word);
  }
  const lineHeight = 60 * 1.08;
  const subSize = 26;
  const subBaseline = H - pad - subSize * 0.3;
  const headTop = (pad + 40 + subBaseline - subSize) / 2 - (lines.length * lineHeight) / 2;
  const headline = lines
    .map(
      (line, i) =>
        textRun(geist700, line, 60, {
          x: pad,
          baseline: headTop + i * lineHeight + 60 * 0.82,
          tracking: -0.03,
        }).d,
    )
    .join('');
  const sub = textRun(
    geist400,
    'AI operations for Gulf freight forwarders · Data stored in the UAE',
    subSize,
    {
      x: pad,
      baseline: subBaseline,
    },
  );
  const og = svg(
    W,
    H,
    `<defs><radialGradient id="glow" gradientUnits="userSpaceOnUse" cx="${W * 0.85}" cy="0" r="${W * 0.7}" gradientTransform="translate(0 0) scale(1 ${r((H * 0.9) / (W * 0.7), 4)})">` +
      `<stop offset="0" stop-color="#F26B3A" stop-opacity=".28"/><stop offset=".5" stop-color="#F26B3A" stop-opacity=".05"/><stop offset=".75" stop-color="#F26B3A" stop-opacity="0"/></radialGradient></defs>` +
      `<rect width="${W}" height="${H}" fill="${bg}"/><rect width="${W}" height="${H}" fill="url(#glow)"/>` +
      logo.body +
      `<path d="${headline}" fill="#F3F2EF"/><path d="${sub.d}" fill="#D2D4D8"/>`,
    [W, H],
  );
  await png(og, `${root}apps/web/public/og.png`);
}

console.log('Brand files written to apps/web/app/ and apps/web/public/brand/');
