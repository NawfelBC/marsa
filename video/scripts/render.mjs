// Renders both formats to out/, then normalises the audio to −14 LUFS (AAC) and checks the size budget.
// Usage (from video/): node scripts/render.mjs [--launch] [--only 16x9|9x16]
// --launch renders the launch video (Launch16x9 / Launch9x16, public/music-launch.mp3) instead of the demo.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundle } from '@remotion/bundler';
import { renderMedia, selectComposition } from '@remotion/renderer';

const VIDEO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(VIDEO, 'out');
const MAX_BYTES = 20 * 1024 * 1024;
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null;
const launch = process.argv.includes('--launch');
const track = launch ? 'music-launch.mp3' : 'music.mp3';

spawnSync('node', [join(VIDEO, 'scripts/sfx.mjs')], { stdio: 'inherit' });
// Our own track (scripts/music.mjs) unless one was put there by hand.
spawnSync('node', [join(VIDEO, 'scripts/music.mjs'), ...(launch ? ['--launch'] : [])], { stdio: 'inherit' });
const music = existsSync(join(VIDEO, 'public', track));
if (!music) console.warn(`No public/${track}: rendering with the effects only (see README › Music).`);

mkdirSync(OUT, { recursive: true });
const serveUrl = await bundle({ entryPoint: join(VIDEO, 'src/index.ts') });

const targets = (
  launch
    ? [
        { id: 'Launch16x9', file: 'marsa-launch-16x9.mp4' },
        { id: 'Launch9x16', file: 'marsa-launch-9x16.mp4' },
      ]
    : [
        { id: 'Demo16x9', file: 'marsa-demo-16x9.mp4' },
        { id: 'Demo9x16', file: 'marsa-demo-9x16.mp4' },
      ]
).filter((t) => !only || t.file.includes(only));

for (const t of targets) {
  const inputProps = { music };
  const composition = await selectComposition({ serveUrl, id: t.id, inputProps });
  const raw = join(OUT, `.raw-${t.file}`);
  let last = -1;
  await renderMedia({
    serveUrl,
    composition,
    inputProps,
    codec: 'h264',
    // The camera never stops moving, so every frame costs bits: the slow preset keeps both files well
    // under 20 MB with room for the music track.
    crf: 21,
    x264Preset: 'slow',
    pixelFormat: 'yuv420p',
    audioCodec: 'aac',
    outputLocation: raw,
    onProgress: ({ progress }) => {
      const pct = Math.floor(progress * 10) * 10;
      if (pct !== last) (console.log(`  ${t.id} ${pct}%`), (last = pct));
    },
  });
  const final = join(OUT, t.file);
  normalise(raw, final, music, launch);
  const size = statSync(final).size;
  console.log(`${final}: ${(size / 1024 / 1024).toFixed(1)} MB`);
  if (size > MAX_BYTES) throw new Error(`${t.file} is over 20 MB`);
}

/**
 * Two-pass EBU R128 loudness normalisation to −14 LUFS, −2 dBTP (AAC adds a little on top); the video stream is copied. Without
 * music the track is a few quiet effects, which normalising would blow up, so it is only limited.
 */
function normalise(input, output, withMusic, limitFirst = false) {
  // The launch video's effects (impact, chime) peak well above its voice: limiting them first lets loudnorm
  // apply one linear gain instead of falling back to its dynamic mode, which lifts the music bed.
  const pre = limitFirst ? 'alimiter=limit=0.5:attack=2:release=50:level=false,' : '';
  const filter = `${pre}loudnorm=I=-14:TP=-2:LRA=11`;
  let af = 'alimiter=limit=0.84';
  if (withMusic) {
    const probe = spawnSync(
      'ffmpeg',
      ['-hide_banner', '-i', input, '-af', `${filter}:print_format=json`, '-f', 'null', '-'],
      { encoding: 'utf8' },
    );
    const open = probe.stderr.lastIndexOf('{');
    const json = JSON.parse(probe.stderr.slice(open, probe.stderr.indexOf('}', open) + 1));
    af = `${filter}:measured_I=${json.input_i}:measured_TP=${json.input_tp}:measured_LRA=${json.input_lra}:measured_thresh=${json.input_thresh}:offset=${json.target_offset}:linear=true`;
    // The effects' transients can still poke over full scale once the mix is lifted to −14 LUFS:
    // limit the samples to −3 dBFS, which leaves room for the AAC encoder's own overshoot.
    af += ',aresample=48000,alimiter=limit=0.708:attack=3:release=60:level=false';
  }
  const res = spawnSync(
    'ffmpeg',
    [
      '-loglevel',
      'error',
      '-y',
      '-i',
      input,
      '-c:v',
      'copy',
      '-af',
      af,
      '-ar',
      '48000',
      '-c:a',
      'aac',
      '-b:a',
      '160k',
      '-movflags',
      '+faststart',
      output,
    ],
    { stdio: 'inherit' },
  );
  if (res.status !== 0) throw new Error(`ffmpeg failed on ${input}`);
  rmSync(input);
}
