// Writes the effects to public/sfx/ when they are missing: the demo video's three with ffmpeg, the launch
// video's sample by sample below. All synthesised (no third-party audio); drop Pixabay files with the same
// names to replace them (see CREDITS.md).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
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

// ---- Launch video effects, sample by sample -----------------------------------------------------

const SR = 48000;
let seed = 0x51ad;
const noise = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 31 - 1;
};
const TAU = 2 * Math.PI;

/** A one-pole low-pass / high-pass pair over a buffer (cutoff may change per sample). */
function onePole(x, cutoff, high = false) {
  const y = new Float32Array(x.length);
  let lp = 0;
  for (let i = 0; i < x.length; i++) {
    const fc = typeof cutoff === 'function' ? cutoff(i / SR) : cutoff;
    const a = 1 - Math.exp((-TAU * fc) / SR);
    lp += a * (x[i] - lp);
    y[i] = high ? x[i] - lp : lp;
  }
  return y;
}

const LAUNCH_EFFECTS = {
  // A notification: two bright bell tones a fourth apart, 0.35 s.
  ping: () => {
    const n = Math.round(0.35 * SR);
    const s = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      const a = t < 0.07 ? Math.exp(-t / 0.05) : 0;
      const b = t >= 0.07 ? Math.exp(-(t - 0.07) / 0.09) : 0;
      s[i] =
        Math.min(1, t / 0.002) *
        (a * (Math.sin(TAU * 1568 * t) + 0.3 * Math.sin(TAU * 3136 * t)) +
          b * (Math.sin(TAU * 2093 * t) + 0.25 * Math.sin(TAU * 4186 * t)));
    }
    return s;
  },
  // Fast typing: key clicks at uneven intervals, each a tick and a soft thock, 1.6 s.
  typing: () => {
    const n = Math.round(1.6 * SR);
    const s = new Float32Array(n);
    let t = 0.02;
    while (t < 1.5) {
      const i0 = Math.round(t * SR);
      const g = 0.6 + 0.4 * Math.abs(noise());
      for (let i = 0; i < 0.03 * SR && i0 + i < n; i++) {
        const u = i / SR;
        s[i0 + i] +=
          g *
          (noise() * Math.exp(-u / 0.004) * 0.7 +
            Math.sin(TAU * (190 + 40 * g) * u) * Math.exp(-u / 0.012) * 0.5);
      }
      t += 0.055 + 0.05 * Math.abs(noise());
    }
    return onePole(s, 6500);
  },
  // A phone vibrating on a desk: two rattly 0.28 s pulses.
  buzz: () => {
    const n = Math.round(0.75 * SR);
    const s = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      const on = (t < 0.28 ? 1 : 0) + (t > 0.4 && t < 0.68 ? 1 : 0);
      const edge = Math.min(1, (t % 0.4) / 0.01);
      const x = Math.sin(TAU * 165 * t);
      s[i] = on * edge * (Math.sign(x) * 0.5 + x * 0.5 + 0.15 * noise());
    }
    return onePole(s, 1800);
  },
  // A record scratch: a sawtooth chord dragged back and forth, through a sweeping filter, 0.45 s.
  scratch: () => {
    const n = Math.round(0.45 * SR);
    const s = new Float32Array(n);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      const rate = 2.6 * Math.sin(TAU * 3.2 * t) + 0.2;
      ph += (rate * 220) / SR;
      const saw = (ph % 1) * 2 - 1 + (((ph * 1.5) % 1) * 2 - 1) * 0.6;
      s[i] = (saw * 0.7 + noise() * 0.5) * Math.abs(rate) * 0.4 * Math.exp(-Math.max(0, t - 0.3) / 0.05);
    }
    return onePole(
      onePole(s, (t) => 800 + 3500 * Math.abs(Math.sin(TAU * 3.2 * t))),
      150,
      true,
    );
  },
  // A riser into the logo: noise opening up and a tone sweeping up, 1.1 s, cut dead at the end.
  riser: () => {
    const n = Math.round(1.1 * SR);
    const s = new Float32Array(n);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      const k = t / 1.1;
      ph += (180 * 2 ** (k * 2.6)) / SR;
      s[i] = (noise() * 0.6 + Math.sin(TAU * ph) * 0.35) * k ** 2.2;
    }
    return onePole(s, (t) => 300 + 9000 * (t / 1.1) ** 2);
  },
  // The impact under the logo: a deep falling boom and a dark noise burst with a long tail, 1.8 s.
  impact: () => {
    const n = Math.round(1.8 * SR);
    const s = new Float32Array(n);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      ph += (36 + 50 * Math.exp(-t / 0.06)) / SR;
      s[i] = Math.sin(TAU * ph) * Math.exp(-t / 0.55) * 0.9 + noise() * Math.exp(-t / 0.25) * 0.35;
    }
    return onePole(s, 900);
  },
  // A soft tick when a flag pops: a short high wooden knock, 60 ms.
  tick: () => {
    const n = Math.round(0.06 * SR);
    const s = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      s[i] = (Math.sin(TAU * 2600 * t) * 0.6 + Math.sin(TAU * 1250 * t) * 0.4) * Math.exp(-t / 0.009);
    }
    return s;
  },
};

for (const [name, make] of Object.entries(LAUNCH_EFFECTS)) {
  const out = join(DIR, `${name}.wav`);
  if (existsSync(out)) continue;
  writeWav(out, make());
  console.log(`Wrote ${out}`);
}

/** Mono samples → a 16-bit stereo WAV, peak at −1 dBFS. */
function writeWav(path, x) {
  const peak = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0) || 1;
  const g = 0.89 / peak;
  const buf = Buffer.alloc(44 + x.length * 4);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + x.length * 4, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(x.length * 4, 40);
  for (let i = 0; i < x.length; i++) {
    const v = Math.round(Math.max(-1, Math.min(1, x[i] * g)) * 32767);
    buf.writeInt16LE(v, 44 + i * 4);
    buf.writeInt16LE(v, 46 + i * 4);
  }
  writeFileSync(path, buf);
}
