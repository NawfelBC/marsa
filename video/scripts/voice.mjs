// The launch video's voice-over: one ElevenLabs request per line of src/launch/script.ts, through the
// endpoint that also returns character timings, so captions and cuts follow the words.
//
//   node scripts/voice.mjs            every enabled line with VOICE.voiceId → public/vo/<id>.mp3 + .json
//   node scripts/voice.mjs --samples  the scene 5 line in every VOICE_CANDIDATES voice → .capture/voice-samples/
//   node scripts/voice.mjs --only rfq,quote
//
// A line is regenerated only when its text, voice, model or settings change (the key is stored in its
// .json): the free plan has few credits. The key comes from video/.env (ELEVENLABS_API_KEY), git-ignored.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const VIDEO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const API = 'https://api.elevenlabs.io/v1/text-to-speech';
const LUFS = -16;
const { LINES, VOICE, VOICE_CANDIDATES, mergeShown } = await import(join(VIDEO, 'src/launch/script.ts'));

const args = process.argv.slice(2);
const samples = args.includes('--samples');
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
const models = args.includes('--models') ? args[args.indexOf('--models') + 1].split(',') : [VOICE.modelId];

const key = readKey();

if (samples) {
  const line = LINES.find((l) => l.id === 'turn');
  const dir = join(VIDEO, '.capture/voice-samples');
  for (const model of models)
    for (const c of VOICE_CANDIDATES)
      await generate(line, { ...VOICE, voiceId: c.voiceId, modelId: model }, join(dir, `${c.name}-${model}`));
  console.log(`Samples in ${dir}`);
} else {
  if (!VOICE.voiceId) throw new Error('Pick a voice first: set VOICE.voiceId in src/launch/script.ts');
  for (const line of LINES) {
    if (line.enabled === false || (only && !only.includes(line.id))) continue;
    await generate(line, VOICE, join(VIDEO, 'public/vo', line.id));
  }
  writeIndex();
}

/** src/launch/vo.json: every enabled line's duration and words, which the timeline is built from. */
function writeIndex() {
  const index = {};
  for (const line of LINES) {
    const path = join(VIDEO, 'public/vo', `${line.id}.json`);
    if (line.enabled === false || !existsSync(path)) continue;
    const { durationMs, words, text } = JSON.parse(readFileSync(path, 'utf8'));
    if (text !== line.text) continue; // stale: the line changed but was not regenerated (--only)
    index[line.id] = { durationMs, words };
  }
  writeFileSync(join(VIDEO, 'src/launch/vo.json'), `${JSON.stringify(index, null, 1)}\n`);
  console.log(`src/launch/vo.json: ${Object.keys(index).length} lines`);
}

async function generate(line, voice, base) {
  const request = {
    text: line.text,
    model_id: voice.modelId,
    voice_settings: voice.settings,
    seed: voice.seed,
  };
  const cacheKey = createHash('sha256')
    .update(JSON.stringify({ voiceId: voice.voiceId, format: voice.outputFormat, ...request }))
    .digest('hex')
    .slice(0, 16);
  const jsonPath = `${base}.json`;
  if (existsSync(`${base}.mp3`) && existsSync(jsonPath)) {
    const cached = JSON.parse(readFileSync(jsonPath, 'utf8'));
    if (cached.key === cacheKey) {
      if (cached.lufs !== LUFS) {
        normalise(`${base}.mp3`);
        writeFileSync(jsonPath, `${JSON.stringify({ ...cached, lufs: LUFS }, null, 1)}\n`);
        return console.log(`  ${line.id}: cached, normalised to ${LUFS} LUFS`);
      }
      return console.log(`  ${line.id}: cached (${base}.mp3)`);
    }
  }
  const res = await fetch(
    `${API}/${voice.voiceId}/with-timestamps?output_format=${encodeURIComponent(voice.outputFormat)}`,
    {
      method: 'POST',
      headers: { 'xi-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    },
  );
  if (!res.ok) throw new Error(`${line.id}: ElevenLabs ${res.status} ${(await res.text()).slice(0, 300)}`);
  const body = await res.json();
  if (!body.alignment) throw new Error(`${line.id}: no alignment in the response`);
  const words = toWords(body.alignment, line.show ?? []);
  mkdirSync(dirname(base), { recursive: true });
  writeFileSync(`${base}.mp3`, Buffer.from(body.audio_base64, 'base64'));
  normalise(`${base}.mp3`);
  const durationMs = Math.round(Math.max(...body.alignment.character_end_times_seconds) * 1000);
  writeFileSync(
    jsonPath,
    `${JSON.stringify({ key: cacheKey, id: line.id, text: line.text, voiceId: voice.voiceId, model: voice.modelId, lufs: LUFS, durationMs, words }, null, 1)}\n`,
  );
  console.log(`  ${line.id}: ${durationMs} ms, ${words.length} words → ${base}.mp3`);
}

/**
 * Character timings → words in @remotion/captions' Caption shape. `alignment` (not the normalised one)
 * follows our own text, so the words match the script; `show` then merges spoken phrases into how they
 * should read ("usemarsa dot com." → "usemarsa.com").
 */
function toWords(alignment, show) {
  const { characters, character_start_times_seconds: starts, character_end_times_seconds: ends } = alignment;
  const words = [];
  let current = null;
  characters.forEach((ch, i) => {
    if (/\s/.test(ch)) {
      current = null;
      return;
    }
    if (!current) {
      current = { text: '', startMs: Math.round(starts[i] * 1000), endMs: 0 };
      words.push(current);
    }
    current.text += ch;
    current.endMs = Math.round(ends[i] * 1000);
  });
  const spaced = words.map((w, i) => ({ ...w, text: i === 0 ? w.text : ` ${w.text}` }));
  return mergeShown(spaced, show).map((w) => ({
    ...w,
    timestampMs: Math.round((w.startMs + w.endMs) / 2),
    confidence: null,
  }));
}

/**
 * Every line at the same loudness, so the voice sits clearly on top of the music in the mix. ElevenLabs
 * delivers around −21 LUFS. Timing is unchanged, so the word timings stay valid.
 */
function normalise(path) {
  const tmp = `${path}.tmp.mp3`;
  const res = spawnSync(
    'ffmpeg',
    [
      '-loglevel',
      'error',
      '-y',
      '-i',
      path,
      '-af',
      `loudnorm=I=${LUFS}:TP=-1.5:LRA=11`,
      '-ar',
      '44100',
      '-b:a',
      '128k',
      tmp,
    ],
    { stdio: 'inherit' },
  );
  if (res.status !== 0) throw new Error(`ffmpeg could not normalise ${path}`);
  renameSync(tmp, path);
}

function readKey() {
  if (process.env.ELEVENLABS_API_KEY) return process.env.ELEVENLABS_API_KEY;
  const env = join(VIDEO, '.env');
  const match = existsSync(env) && readFileSync(env, 'utf8').match(/^ELEVENLABS_API_KEY=(.+)$/m);
  if (!match) throw new Error('Set ELEVENLABS_API_KEY in video/.env (git-ignored)');
  return match[1].trim().replace(/^["']|["']$/g, '');
}
