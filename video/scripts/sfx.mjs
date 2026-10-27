// Writes the three effects to public/sfx/ with ffmpeg when they are missing. They are synthesised (no
// third-party audio); drop Pixabay files with the same names to replace them (see CREDITS.md).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'public/sfx');

const EFFECTS = {
  // A soft, short tick: filtered noise, 40 ms.
  click: [
    '-f',
    'lavfi',
    '-i',
    'anoisesrc=d=0.04:c=white:a=0.5:r=48000',
    '-af',
    'highpass=f=1800,lowpass=f=5200,afade=t=out:st=0:d=0.04:curve=exp,volume=0.9',
  ],
  // An airy pass: pink noise, band-limited, swelling then fading, 0.5 s.
  whoosh: [
    '-f',
    'lavfi',
    '-i',
    'anoisesrc=d=0.5:c=pink:a=0.6:r=48000',
    '-af',
    'highpass=f=300,lowpass=f=2400,afade=t=in:st=0:d=0.28:curve=qsin,afade=t=out:st=0.28:d=0.22:curve=qsin,volume=0.8',
  ],
  // Two clear partials (E6 and B6) with a gentle exponential tail, 1.2 s.
  chime: [
    '-f',
    'lavfi',
    '-i',
    'sine=f=1318.5:d=1.2:r=48000',
    '-f',
    'lavfi',
    '-i',
    'sine=f=1975.5:d=1.2:r=48000',
    '-filter_complex',
    '[0]volume=0.5[a];[1]volume=0.22[b];[a][b]amix=inputs=2:normalize=0,afade=t=in:st=0:d=0.005,afade=t=out:st=0.005:d=1.19:curve=exp,volume=0.8',
  ],
};

mkdirSync(DIR, { recursive: true });
for (const [name, argv] of Object.entries(EFFECTS)) {
  const out = join(DIR, `${name}.wav`);
  if (existsSync(out)) continue;
  const res = spawnSync('ffmpeg', ['-loglevel', 'error', '-y', ...argv, '-ac', '2', out], {
    stdio: 'inherit',
  });
  if (res.status !== 0) throw new Error(`ffmpeg failed for ${name}`);
  console.log(`Wrote ${out}`);
}
