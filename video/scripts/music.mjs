// Writes public/music.mp3: a calm, minimal electronic bed composed for this video, rendered sample by
// sample (no third-party audio, no AI). 120 BPM with beat 0 at 0 s, so every cut in src/timeline.ts
// lands on a beat; the arrangement follows the scenes (intro, groove, a lift for the crew montage,
// drums out for the end card). Deterministic: the same file every run.
// Usage (from video/): node scripts/music.mjs [--force]
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const VIDEO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(VIDEO, 'public/music.mp3');
if (existsSync(OUT) && !process.argv.includes('--force')) {
  console.log(`${OUT} exists (use --force to write it again)`);
  process.exit(0);
}

const SR = 48000;
const BPM = 120;
const BEAT = 60 / BPM;
const LENGTH = 54; // seconds; the video is 53
const N = SR * LENGTH;
const L = new Float32Array(N);
const R = new Float32Array(N);

// Scene starts in beats (src/timeline.ts): title 0, inbox 6, pricing 12, documents 30, invoice 46,
// montage 58, approve 80, brief 88, end 96.
const DRUMS_IN = 6;
const GROOVE = 12;
const LIFT = [58, 80];
const DRUMS_OUT = 96;

// Am – F – C – G, one chord a bar, voiced close around middle C.
const CHORDS = [
  { root: 45, pad: [57, 60, 64, 67] }, // Am7: A C E G
  { root: 41, pad: [53, 57, 60, 64] }, // Fmaj7: F A C E
  { root: 48, pad: [55, 60, 64, 67] }, // C: G C E G
  { root: 43, pad: [55, 59, 62, 67] }, // G: G B D G
];
const chordAt = (beat) => CHORDS[Math.floor(beat / 4) % CHORDS.length];
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

let seed = 0x5eed;
const noise = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 31 - 1;
};

function add(start, samples, gainL, gainR) {
  const i0 = Math.round(start * SR);
  for (let i = 0; i < samples.length && i0 + i < N; i++) {
    if (i0 + i < 0) continue;
    L[i0 + i] += samples[i] * gainL;
    R[i0 + i] += samples[i] * gainR;
  }
}

const pan = (p) => [Math.cos(((p + 1) * Math.PI) / 4), Math.sin(((p + 1) * Math.PI) / 4)];

// ---- Instruments -------------------------------------------------------------------------------

/** A soft pad note: three slightly detuned sines, slow attack and release. */
function pad(midi, start, dur) {
  const rel = 0.9;
  const len = Math.round((dur + rel) * SR);
  for (const cents of [-7, 0, 7]) {
    const f = hz(midi) * 2 ** (cents / 1200);
    const s = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const t = i / SR;
      const env = Math.min(1, t / 0.7) * (t > dur ? Math.exp(-(t - dur) / 0.3) : 1);
      s[i] =
        (Math.sin(2 * Math.PI * f * t) +
          0.22 * Math.sin(4 * Math.PI * f * t) +
          0.08 * Math.sin(6 * Math.PI * f * t)) *
        env;
    }
    const [gl, gr] = pan(cents / 14);
    add(start, s, 0.03 * gl, 0.03 * gr);
  }
}

/** A round bass pluck. */
function bass(midi, start, dur, gain) {
  const len = Math.round(dur * SR);
  const f = hz(midi);
  const s = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const env = Math.min(1, t / 0.006) * Math.exp(-t / 0.22) * Math.min(1, (dur - t) / 0.02);
    s[i] = (Math.sin(2 * Math.PI * f * t) + 0.25 * Math.sin(4 * Math.PI * f * t)) * env;
  }
  add(start, s, gain, gain);
}

/** A soft kick: a sine falling from 120 to 45 Hz. */
function kick(start, gain) {
  const len = Math.round(0.45 * SR);
  const s = new Float32Array(len);
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    phase += (2 * Math.PI * (45 + 75 * Math.exp(-t / 0.03))) / SR;
    s[i] = Math.sin(phase) * Math.exp(-t / 0.16);
  }
  add(start, s, gain, gain);
}

/** A closed hat: high-passed noise, very short. */
function hat(start, gain, p = 0.25) {
  const len = Math.round(0.08 * SR);
  const s = new Float32Array(len);
  let a = 0;
  let b = 0;
  for (let i = 0; i < len; i++) {
    const x = noise();
    const d1 = x - a;
    const d2 = d1 - b;
    a = x;
    b = d1;
    s[i] = d2 * Math.exp(-(i / SR) / 0.022);
  }
  const [gl, gr] = pan(p);
  add(start, s, gain * gl, gain * gr);
}

/** A soft clap: three quick noise bursts, low-passed. */
function clap(start, gain) {
  const len = Math.round(0.3 * SR);
  const s = new Float32Array(len);
  let y = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const env = [0, 0.011, 0.022].reduce(
      (e, o) => e + (t >= o ? Math.exp(-(t - o) / (o === 0.022 ? 0.09 : 0.008)) : 0),
      0,
    );
    y += 0.35 * (noise() - y);
    s[i] = y * env;
  }
  add(start, s, gain, gain);
}

/** A bell-like pluck for the arpeggio, with a ping-pong echo on the dotted eighth. */
function pluck(midi, start, gain) {
  const len = Math.round(0.9 * SR);
  const f = hz(midi);
  const s = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const env = Math.min(1, t / 0.003) * Math.exp(-t / 0.2);
    s[i] = (Math.sin(2 * Math.PI * f * t) + 0.2 * Math.sin(6 * Math.PI * f * t) * Math.exp(-t / 0.05)) * env;
  }
  add(start, s, gain * 0.8, gain * 0.8);
  for (let k = 1; k <= 3; k++) {
    const g = gain * 0.38 ** k;
    add(start + k * BEAT * 0.75, s, k % 2 ? g : g * 0.3, k % 2 ? g * 0.3 : g);
  }
}

// ---- Arrangement --------------------------------------------------------------------------------

const totalBeats = Math.ceil(LENGTH / BEAT);
const lift = (beat) => beat >= LIFT[0] && beat < LIFT[1];

for (let bar = 0; bar * 4 < totalBeats; bar++) {
  const t = bar * 4 * BEAT;
  const last = bar * 4 >= DRUMS_OUT;
  // From the end card on, the chord (Am) holds to the end.
  for (const note of chordAt(bar * 4).pad) pad(note, t, last ? LENGTH - t - 0.9 : 4 * BEAT);
  if (last) break;
}

const ARP = [0, 1, 2, 3, 2, 1, 3, 2];
for (let beat = 0; beat < totalBeats; beat++) {
  const t = beat * BEAT;
  const chord = chordAt(beat);
  const groove = beat >= DRUMS_IN && beat < DRUMS_OUT;

  // Arpeggio in eighths, two octaves above the pad (it carries on phone speakers); quieter in the
  // intro and the outro.
  const arpGain = beat < GROOVE ? 0.035 : beat >= DRUMS_OUT ? 0.03 : lift(beat) ? 0.06 : 0.048;
  if (beat < DRUMS_OUT + 6) {
    for (let e = 0; e < 2; e++) {
      const step = ARP[((beat % 4) * 2 + e) % ARP.length];
      pluck(chord.pad[step] + 24, t + e * BEAT * 0.5, arpGain);
    }
  }

  if (!groove) continue;
  // Kick on every beat, easing in over the first two.
  kick(t, 0.28 * Math.min(1, (beat - DRUMS_IN + 1) / 3));
  if (beat >= GROOVE) {
    // Bass on the off-beat, hats on the off-beat (sixteenths during the montage).
    bass(chord.root, t + BEAT * 0.5, BEAT * 0.45, 0.13);
    hat(t + BEAT * 0.5, 0.09);
    if (lift(beat)) {
      hat(t + BEAT * 0.25, 0.03, -0.3);
      hat(t + BEAT * 0.75, 0.03, -0.3);
      if (beat % 2 === 1) clap(t, 0.11);
    }
  }
}

// Sidechain-style pump: the pad and arpeggio duck a little under each kick, which keeps it moving.
for (let i = 0; i < N; i++) {
  const beatPos = i / SR / BEAT;
  const beat = Math.floor(beatPos);
  if (beat < DRUMS_IN || beat >= DRUMS_OUT) continue;
  const since = (beatPos - beat) * BEAT;
  const duck = 1 - 0.28 * Math.exp(-since / 0.12);
  L[i] *= duck;
  R[i] *= duck;
}

// ---- Master: gentle saturation, peak at −1 dBFS, 16-bit WAV, then MP3 ---------------------------

let peak = 0;
for (let i = 0; i < N; i++) {
  L[i] = Math.tanh(1.2 * L[i]) / Math.tanh(1.2);
  R[i] = Math.tanh(1.2 * R[i]) / Math.tanh(1.2);
  peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
}
const norm = 0.89 / peak;
const wav = Buffer.alloc(44 + N * 4);
wav.write('RIFF', 0);
wav.writeUInt32LE(36 + N * 4, 4);
wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(2, 22);
wav.writeUInt32LE(SR, 24);
wav.writeUInt32LE(SR * 4, 28);
wav.writeUInt16LE(4, 32);
wav.writeUInt16LE(16, 34);
wav.write('data', 36);
wav.writeUInt32LE(N * 4, 40);
for (let i = 0; i < N; i++) {
  wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, L[i] * norm)) * 32767), 44 + i * 4);
  wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, R[i] * norm)) * 32767), 46 + i * 4);
}
const tmp = join(tmpdir(), `marsa-music-${process.pid}.wav`);
writeFileSync(tmp, wav);
mkdirSync(dirname(OUT), { recursive: true });
const res = spawnSync(
  'ffmpeg',
  [
    '-loglevel',
    'error',
    '-y',
    '-i',
    tmp,
    '-af',
    'highpass=f=30,bass=g=-4:f=110,treble=g=3:f=2500',
    '-c:a',
    'libmp3lame',
    '-b:a',
    '192k',
    OUT,
  ],
  { stdio: 'inherit' },
);
rmSync(tmp);
if (res.status !== 0) throw new Error('ffmpeg could not encode the music');
console.log(`Wrote ${OUT}`);
