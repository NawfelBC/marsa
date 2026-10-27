// Renders one still per beat of the story in both formats to .capture/stills/, plus a contact sheet
// per format, to check every scene for cut-off text, soft screenshots or wrong data before rendering.
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundle } from '@remotion/bundler';
import { renderStill, selectComposition } from '@remotion/renderer';

const VIDEO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(VIDEO, '.capture/stills');
mkdirSync(OUT, { recursive: true });

// Scene start + offset: the moments a viewer must be able to read (see src/timeline.ts).
const { TIMELINE } = await import(join(VIDEO, 'src/timeline.ts')); // Node strips the types
const AT = {
  title: [60],
  inbox: [70],
  pricing: [60, 110, 160, 250],
  documents: [40, 110, 210],
  invoice: [30, 120],
  montage: [40, 75, 105, 135, 165, 195, 225, 255, 285, 315],
  approve: [40, 62, 105],
  brief: [90],
  end: [100],
};
const frames = TIMELINE.flatMap((s) => (AT[s.id] ?? []).map((o) => ({ id: s.id, frame: s.from + o })));

const serveUrl = await bundle({ entryPoint: join(VIDEO, 'src/index.ts') });
for (const id of ['Demo16x9', 'Demo9x16']) {
  const composition = await selectComposition({ serveUrl, id, inputProps: { music: false } });
  const files = [];
  for (const f of frames) {
    const output = join(OUT, `${id}-${String(f.frame).padStart(4, '0')}-${f.id}.png`);
    await renderStill({ serveUrl, composition, frame: f.frame, output, inputProps: { music: false } });
    files.push(output);
  }
  const portrait = id.endsWith('9x16');
  const [w, h, cols] = portrait ? [270, 480, 8] : [480, 270, 4];
  const inputs = files.flatMap((f) => ['-i', f]);
  const chains = files.map((_, i) => `[${i}]scale=${w}:${h}[v${i}]`).join(';');
  const layout = files.map((_, i) => `${(i % cols) * w}_${Math.floor(i / cols) * h}`).join('|');
  spawnSync(
    'ffmpeg',
    [
      '-loglevel',
      'error',
      '-y',
      ...inputs,
      '-filter_complex',
      `${chains};${files.map((_, i) => `[v${i}]`).join('')}xstack=inputs=${files.length}:layout=${layout}`,
      join(OUT, `${id}-sheet.png`),
    ],
    { stdio: 'inherit' },
  );
  console.log(`${id}: ${files.length} stills, sheet at ${join(OUT, `${id}-sheet.png`)}`);
}
