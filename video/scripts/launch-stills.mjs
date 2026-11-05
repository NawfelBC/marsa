// Stills of the launch video to check before rendering: one frame per scene in both formats with a contact
// sheet each, and the character's pose sheet. Output: .capture/launch/.
// Usage (from video/): node scripts/launch-stills.mjs [--at 0.6]   (where in each scene, 0…1)
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundle } from '@remotion/bundler';
import { renderStill, selectComposition } from '@remotion/renderer';

const VIDEO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(VIDEO, '.capture/launch');
mkdirSync(OUT, { recursive: true });
const at = process.argv.includes('--at') ? Number(process.argv[process.argv.indexOf('--at') + 1]) : 0.7;

const { LAUNCH } = await import(join(VIDEO, 'src/launch/timing.ts'));
const serveUrl = await bundle({ entryPoint: join(VIDEO, 'src/index.ts') });
const inputProps = { music: false };

for (const id of ['Launch16x9', 'Launch9x16']) {
  const composition = await selectComposition({ serveUrl, id, inputProps });
  const files = [];
  for (const s of LAUNCH) {
    const frame = s.from + Math.min(s.duration - 1, Math.round(s.duration * at));
    const output = join(OUT, `${id}-${String(frame).padStart(4, '0')}-${s.id}.png`);
    await renderStill({ serveUrl, composition, frame, output, inputProps });
    files.push(output);
  }
  const portrait = id.endsWith('9x16');
  const [w, h, cols] = portrait ? [270, 480, 8] : [480, 270, 4];
  sheet(files, w, h, cols, join(OUT, `${id}-sheet.png`));
  console.log(`${id}: ${files.length} stills, sheet at ${join(OUT, `${id}-sheet.png`)}`);
}

const poses = await selectComposition({ serveUrl, id: 'LaunchCharacterPoses', inputProps: {} });
await renderStill({ serveUrl, composition: poses, frame: 45, output: join(OUT, 'character-poses.png') });
console.log(`Character: ${join(OUT, 'character-poses.png')}`);

function sheet(files, w, h, cols, output) {
  const n = files.length;
  const rows = Math.ceil(n / cols);
  const chains = files.map((_, i) => `[${i}]scale=${w}:${h}[v${i}]`).join(';');
  const layout = files.map((_, i) => `${(i % cols) * w}_${Math.floor(i / cols) * h}`).join('|');
  const res = spawnSync(
    'ffmpeg',
    [
      '-loglevel',
      'error',
      '-y',
      ...files.flatMap((f) => ['-i', f]),
      '-filter_complex',
      `${chains};${files.map((_, i) => `[v${i}]`).join('')}xstack=inputs=${n}:layout=${layout}:fill=black,pad=${cols * w}:${rows * h}:0:0:black`,
      output,
    ],
    { stdio: 'inherit' },
  );
  if (res.status !== 0) throw new Error(`ffmpeg failed on ${output}`);
}
