// Side-by-side before/after image for the audit highlights: node ui-audit/scripts/compose.mjs <before.png>
// <after.png> <out.png> "<caption>" [max height in px of each side, default 1100]
import sharp from 'sharp';

const [before, after, out, caption = '', maxHeight = '1100'] = process.argv.slice(2);
const WIDTH = 760; // each side
const GAP = 24;
const HEAD = 56;

async function side(file) {
  const img = sharp(file);
  const { width, height } = await img.metadata();
  const scale = WIDTH / width;
  const h = Math.min(Math.round(height * scale), Number(maxHeight));
  return {
    buffer: await img
      .resize({ width: WIDTH })
      .extract({ left: 0, top: 0, width: WIDTH, height: h })
      .png()
      .toBuffer(),
    h,
  };
}

const [a, b] = await Promise.all([side(before), side(after)]);
const height = HEAD + Math.max(a.h, b.h);
const width = WIDTH * 2 + GAP;
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const label = Buffer.from(
  `<svg width="${width}" height="${HEAD}" xmlns="http://www.w3.org/2000/svg">
    <rect width="100%" height="100%" fill="#f2f1ee"/>
    <text x="0" y="22" font-family="Helvetica, Arial" font-size="17" font-weight="700" fill="#18191b">${esc(caption)}</text>
    <text x="0" y="46" font-family="Helvetica, Arial" font-size="14" fill="#64676f">Before</text>
    <text x="${WIDTH + GAP}" y="46" font-family="Helvetica, Arial" font-size="14" fill="#64676f">After</text>
  </svg>`,
);
await sharp({ create: { width, height, channels: 3, background: '#f2f1ee' } })
  .composite([
    { input: label, left: 0, top: 0 },
    { input: a.buffer, left: 0, top: HEAD },
    { input: b.buffer, left: WIDTH + GAP, top: HEAD },
  ])
  .png({ compressionLevel: 9 })
  .toFile(out);
process.stdout.write(`${out}\n`);
