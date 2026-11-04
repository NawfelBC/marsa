// Writes public/music.mp3: a calm, minimal electronic bed composed for this video, rendered sample by
// sample (no third-party audio, no AI). 120 BPM with beat 0 at 0 s, so every cut in src/timeline.ts
// lands on a beat; the arrangement follows the scenes (intro, groove, a lift for the crew montage,
// drums out for the end card). Deterministic: the same file every run.
// With --launch it writes public/music-launch.mp3 for the launch video instead: tense and building through
// the chaos, silence at the freeze frame, a confident drop on the logo. Its sections follow the launch
// timeline (src/launch/timing.ts), so run it again after the voice changes.
// Usage (from video/): node scripts/music.mjs [--launch] [--force]
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const VIDEO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LAUNCH = process.argv.includes('--launch');
const OUT = join(VIDEO, LAUNCH ? 'public/music-launch.mp3' : 'public/music.mp3');


const SR = 48000;
const BPM = 120;
const BEAT = 60 / BPM;
// Seconds of each launch scene's start, from the timeline the voice sets.
const timing = LAUNCH ? await import(join(VIDEO, 'src/launch/timing.ts')) : null;
// The launch track is written for one timeline: a sidecar records which, so a voice change regenerates it.
// A track put there by hand has no sidecar and is never overwritten.
const SIDECAR = join(VIDEO, 'public/music-launch.json');
const stamp = timing ? JSON.stringify(timing.LAUNCH.map((x) => [x.id, x.from])) : '';
const ours = LAUNCH && existsSync(SIDECAR) && readFileSync(SIDECAR, 'utf8').trim() !== stamp;
if (existsSync(OUT) && !process.argv.includes('--force') && !ours) {
  console.log(`${OUT} is up to date (use --force to write it again)`);
  process.exit(0);
}
const SCENE = timing ? Object.fromEntries(timing.LAUNCH.map((x) => [x.id, x.from / 30])) : {};
const LAUNCH_END = timing ? timing.LAUNCH_FRAMES / 30 : 0;
const LENGTH = LAUNCH ? Math.ceil(LAUNCH_END) + 1 : 54; // seconds; the demo video is 53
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

if (LAUNCH) arrangeLaunch();
else arrangeDemo();

function arrangeDemo() {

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
}

/**
 * The launch video. A minor loop (Am F Dm E) that gets busier every scene until the record scratch, then
 * nothing; the drop lands with the logo's dot in a major key (C G Am F), steady under the voice, lifting
 * through the crew and settling for the end card.
 */
function arrangeLaunch() {
  const MINOR = [
    { root: 45, pad: [57, 60, 64, 69] }, // Am
    { root: 41, pad: [57, 60, 65, 69] }, // F
    { root: 50, pad: [57, 62, 65, 69] }, // Dm
    { root: 40, pad: [56, 59, 64, 68] }, // E (the leading tone pulls back to Am)
  ];
  const MAJOR = [
    { root: 48, pad: [55, 60, 64, 67] }, // C
    { root: 43, pad: [55, 59, 62, 67] }, // G
    { root: 45, pad: [57, 60, 64, 69] }, // Am
    { root: 41, pad: [57, 60, 65, 69] }, // F
  ];
  const beatOf = (sec) => Math.round(sec / BEAT);
  const flood = beatOf(SCENE.flood);
  const chase = beatOf(SCENE.chase);
  // The scratch, when the customer's message has landed, and the drop, when the logo's dot lands.
  const stop = SCENE.lost + timing.LOST_FREEZE / 30;
  const drop = beatOf(SCENE.turn + timing.LOGO_DROP / 30);
  const lift = [
    [beatOf(SCENE.compare), beatOf(SCENE.won)],
    [beatOf(SCENE.docs), beatOf(SCENE.brief)],
  ];
  const trust = beatOf(SCENE.trust);
  const endCard = beatOf(SCENE.end);
  const last = Math.floor(LAUNCH_END / BEAT);

  // Tension: one chord a bar until the chase, then one every two beats.
  for (let beat = 0; beat * BEAT < stop; ) {
    const len = beat < chase ? 4 : 2;
    const chord = MINOR[Math.floor(beat < chase ? beat / 4 : chase / 4 + (beat - chase) / 2) % 4];
    const dur = Math.min(len * BEAT, stop - beat * BEAT);
    for (const note of chord.pad) pad(note, beat * BEAT, dur);
    beat += len;
  }
  for (let beat = 0; beat * BEAT < stop; beat++) {
    const t = beat * BEAT;
    const chord = MINOR[Math.floor(beat < chase ? beat / 4 : chase / 4 + (beat - chase) / 2) % 4];
    const build = Math.min(1, Math.max(0, (t - SCENE.flood) / (stop - SCENE.flood)));
    // A clock-like tick through the calm, then the arpeggio and drums pile in.
    if (beat < flood) hat(t, 0.05, 0.4);
    const steps = beat < flood ? 1 : beat < chase ? 2 : 4;
    for (let e = 0; e < steps; e++) {
      if (t + (e * BEAT) / steps >= stop) break;
      pluck(chord.pad[(beat * steps + e) % 4] + 12, t + (e * BEAT) / steps, 0.035 + 0.03 * build);
    }
    if (beat < flood) continue;
    kick(t, 0.24 + 0.08 * build);
    bass(chord.root, t + BEAT * 0.5, BEAT * 0.4, 0.12);
    if (t + BEAT * 0.5 < stop) hat(t + BEAT * 0.5, 0.08);
    if (beat >= chase) {
      hat(t + BEAT * 0.25, 0.035, -0.3);
      if (t + BEAT * 0.75 < stop) hat(t + BEAT * 0.75, 0.035, -0.3);
      if (beat % 2 === 1) clap(t, 0.1);
    }
  }
  // A rising noise wash across the chase, cut dead at the scratch.
  {
    const from = SCENE.chase;
    const len = Math.round((stop - from) * SR);
    const s = new Float32Array(len);
    let y = 0;
    for (let i = 0; i < len; i++) {
      const k = i / len;
      y += (0.02 + 0.3 * k * k) * (noise() - y);
      s[i] = y * k * k;
    }
    add(from, s, 0.12, 0.12);
  }
  // Hard stop at the scratch: nothing may ring past it.
  for (let i = Math.round(stop * SR); i < Math.round((drop * BEAT - 0.02) * SR) && i < N; i++) {
    L[i] = 0;
    R[i] = 0;
  }

  // Confidence: from the drop to the end.
  for (let beat = drop; beat <= last; beat++) {
    const t = beat * BEAT;
    const k = beat - drop;
    const chord = MAJOR[Math.floor(k / 4) % 4];
    if (k % 4 === 0) {
      const ring = beat >= endCard ? LENGTH - t - 1 : 4 * BEAT;
      for (const note of chord.pad) pad(note, t, ring);
      if (beat >= endCard) break;
    }
    const lifted = lift.some(([a, b]) => beat >= a && beat < b);
    const soft = beat >= trust;
    for (let e = 0; e < 2; e++) {
      const step = [0, 2, 1, 3, 2, 0, 3, 1][(k * 2 + e) % 8];
      pluck(chord.pad[step] + 12, t + e * BEAT * 0.5, soft ? 0.035 : lifted ? 0.055 : 0.045);
    }
    kick(t, k === 0 ? 0.42 : soft ? (k % 2 === 0 ? 0.2 : 0) : 0.27);
    bass(chord.root, t + BEAT * 0.5, BEAT * 0.45, soft ? 0.09 : 0.13);
    hat(t + BEAT * 0.5, soft ? 0.05 : 0.08);
    if (lifted) {
      hat(t + BEAT * 0.25, 0.03, -0.3);
      hat(t + BEAT * 0.75, 0.03, -0.3);
    }
    if (!soft && beat % 2 === 1) clap(t, 0.1);
  }
  // The end card: the arpeggio walks down the last chord and rings out.
  MAJOR[0].pad.forEach((note, i) => pluck(note + 12, (endCard + i) * BEAT, 0.04));

  // Sidechain-style pump wherever the kick plays.
  for (let i = 0; i < N; i++) {
    const sec = i / SR;
    const beatPos = sec / BEAT;
    const beat = Math.floor(beatPos);
    const groove = (beat >= flood && sec < stop) || (beat >= drop && beat < endCard);
    if (!groove) continue;
    const duck = 1 - 0.25 * Math.exp(-((beatPos - beat) * BEAT) / 0.12);
    L[i] *= duck;
    R[i] *= duck;
  }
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
if (LAUNCH) writeFileSync(SIDECAR, `${stamp}\n`);
console.log(`Wrote ${OUT}`);
