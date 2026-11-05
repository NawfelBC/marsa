import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { CANONICAL_ANCHOR, anchorNow } from '@marsa/core/anchor';
import { CLOCK_FIELDS, fixtureKey, normalizeForFixture, shiftAnswerDates, shiftWrittenDates } from '../hash';
import {
  LlmError,
  type EmbedRequest,
  type LlmErrorKind,
  type LlmProvider,
  type LlmResult,
  type LlmUsage,
  type RequestPart,
  type StructuredRequest,
  type TextRequest,
} from './types';

// The fake provider (06-ai-layer §4): every test, CI and the offline demo. Replays recorded responses
// keyed by prompt, version, input and files; records them from a real provider; or (UI development
// only) answers with a deterministic schema-valid stub.

export type FakeMode = 'replay' | 'record' | 'generic';

export interface Recording {
  promptKey: string;
  promptVersion: number;
  key: string;
  inputPreview: string;
  response: { data: unknown; rawText: string };
  usage: LlmUsage;
  model: string;
  recordedAt: string;
  /** How long the real provider took (recordings made since M13): offline replay paces itself on it. */
  latencyMs?: number;
  /** The input as hashed (since M13), so a replay that misses can be compared with what was recorded. */
  input?: unknown;
  /** The demo anchor the answer was recorded on (since M13): replay moves its dates by the difference. */
  anchor?: string;
  /** The clock words the input had (`CLOCK_FIELDS`), hashed as placeholders: replay puts the current ones in. */
  clock?: Record<string, string>;
}

function clockOf(input: unknown): Record<string, string> {
  if (!input || typeof input !== 'object') return {};
  const fields = input as Record<string, unknown>;
  return Object.fromEntries(
    CLOCK_FIELDS.flatMap((f) => (typeof fields[f] === 'string' ? [[f, fields[f]]] : [])),
  );
}

/** A stored input without attachment sizes: inputs recorded before B267 kept them, and they change with the file. */
function withoutSizes(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutSizes);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).flatMap(([k, v]) => (k === 'sizeBytes' ? [] : [[k, withoutSizes(v)]])),
    );
  return value;
}

/** Every string in `value` with `from` replaced by `to`. */
function replaceText(value: unknown, from: string, to: string): unknown {
  if (typeof value === 'string') return value.split(from).join(to);
  if (Array.isArray(value)) return value.map((v) => replaceText(v, from, to));
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, replaceText(v, from, to)]));
  return value;
}

/**
 * The recorded answer with the current clock words where it quotes the recorded ones, or null when it
 * does not quote one that changed (it would then tell the reader a stale deadline).
 */
function withCurrentClock(data: unknown, recorded: Record<string, string>, input: unknown): unknown {
  const current = clockOf(input);
  let out = data;
  for (const [field, then] of Object.entries(recorded)) {
    const now = current[field];
    if (now === undefined || now === then) continue;
    if (!JSON.stringify(out).includes(JSON.stringify(then).slice(1, -1))) return null;
    out = replaceText(out, then, now);
  }
  return out;
}

export class FixtureMissingError extends Error {
  constructor(
    public readonly promptKey: string,
    public readonly key: string,
    public readonly inputPreview: string,
  ) {
    super(`No recording for ${promptKey} (${key.slice(0, 12)}). Input: ${inputPreview}`);
    this.name = 'FixtureMissingError';
  }
}

export interface FixtureStore {
  get(promptKey: string, key: string): Promise<Recording | null>;
  put(recording: Recording): Promise<void>;
  /** Every recording of a prompt: the last resort for a file rendered on the reset day (B269). */
  list?(promptKey: string): Promise<Recording[]>;
}

/** Recordings on disk: <dir>/<promptKey>/<key>.json (packages/fixtures/recordings). */
export class DirectoryFixtureStore implements FixtureStore {
  constructor(private readonly dir: string) {}

  private path(promptKey: string, key: string) {
    return join(this.dir, promptKey.replace(/[^a-z0-9._-]/gi, '_'), `${key}.json`);
  }

  async get(promptKey: string, key: string): Promise<Recording | null> {
    try {
      return JSON.parse(await readFile(this.path(promptKey, key), 'utf8')) as Recording;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  async put(recording: Recording): Promise<void> {
    const path = this.path(recording.promptKey, recording.key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, `${JSON.stringify(recording, null, 2)}\n`);
    this.listed.delete(recording.promptKey);
  }

  private readonly listed = new Map<string, Promise<Recording[]>>();

  list(promptKey: string): Promise<Recording[]> {
    const folder = dirname(this.path(promptKey, 'x'));
    let all = this.listed.get(promptKey);
    if (!all) {
      all = readdir(folder)
        .catch(() => [] as string[])
        .then((files) =>
          Promise.all(
            files
              .filter((f) => f.endsWith('.json'))
              .map(async (f) => JSON.parse(await readFile(join(folder, f), 'utf8')) as Recording),
          ),
        );
      this.listed.set(promptKey, all);
    }
    return all;
  }
}

export class MemoryFixtureStore implements FixtureStore {
  readonly recordings = new Map<string, Recording>();
  async get(promptKey: string, key: string) {
    return this.recordings.get(`${promptKey}/${key}`) ?? null;
  }
  async put(recording: Recording) {
    this.recordings.set(`${recording.promptKey}/${recording.key}`, recording);
  }
  async list(promptKey: string) {
    return [...this.recordings.values()].filter((r) => r.promptKey === promptKey);
  }
}

/** A schema-valid stub from the provider JSON schema: first enum value, nulls where allowed, empty lists. */
export function stubFromSchema(schema: Record<string, unknown>, defs: Record<string, unknown> = {}): unknown {
  const allDefs = { ...defs, ...((schema.$defs as Record<string, unknown>) ?? {}) };
  if (typeof schema.$ref === 'string') {
    const name = schema.$ref.split('/').pop()!;
    return stubFromSchema((allDefs[name] as Record<string, unknown>) ?? {}, allDefs);
  }
  if (Array.isArray(schema.enum)) return schema.enum[0];
  const variants = (schema.anyOf ?? schema.oneOf) as Array<Record<string, unknown>> | undefined;
  if (variants) {
    return variants.some((v) => v.type === 'null') ? null : stubFromSchema(variants[0] ?? {}, allDefs);
  }
  const type = Array.isArray(schema.type)
    ? schema.type.includes('null')
      ? 'null'
      : schema.type[0]
    : schema.type;
  switch (type) {
    case 'null':
      return null;
    case 'object':
      return Object.fromEntries(
        Object.entries((schema.properties as Record<string, Record<string, unknown>>) ?? {}).map(([k, v]) => [
          k,
          stubFromSchema(v, allDefs),
        ]),
      );
    case 'array':
      return [];
    case 'number':
    case 'integer':
      return typeof schema.minimum === 'number' ? schema.minimum : 0;
    case 'boolean':
      return false;
    default:
      return '';
  }
}

function fileShas(parts: RequestPart[]): string[] {
  return parts.flatMap((p) => ('file' in p ? [p.file.sha256] : []));
}

export interface FakeOptions {
  mode: FakeMode;
  store: FixtureStore;
  /** Required in record mode: the real provider whose answers are recorded. */
  delegate?: LlmProvider;
  /** Simulated latency in ms (06 §4: 300 ms in tests, 2–6 s in the demo). */
  latencyMs?: number | (() => number);
  /**
   * Offline demo pacing (09 §3.5): a found recording is answered after factor × its recorded latency,
   * never sooner than minMs, so the crew still visibly works. Replaces `latencyMs` for found answers.
   */
  replayPacing?: { factor: number; minMs: number };
  /** Where a replay that finds no recording writes the input it hashed (AI_FIXTURE_MISS_DIR), to compare. */
  missDir?: string;
  /** Record mode: keep an existing recording instead of calling the real provider (AI_RECORD_ONLY_MISSING). */
  onlyMissing?: boolean;
  now?: () => Date;
}

/** The wait before a replayed answer under offline pacing (09 §3.5: 60% of the recorded latency, ≥ 1.5 s). */
export function pacedLatency(
  recordedMs: number | undefined,
  pacing: { factor: number; minMs: number },
): number {
  return Math.max(pacing.minMs, Math.round((recordedMs ?? 0) * pacing.factor));
}

export class FakeLlmProvider implements LlmProvider {
  readonly id = 'fake';
  readonly supports = {
    pdfInput: true,
    imageInput: true,
    jsonSchema: true,
    thinking: false,
    maxInlineBytes: 15 * 1024 * 1024,
  };
  private readonly injected: LlmErrorKind[] = [];

  constructor(private readonly options: FakeOptions) {}

  /** Makes the next calls fail with these kinds, in order (e.g. rate_limited twice, then success). */
  injectErrors(...kinds: LlmErrorKind[]) {
    this.injected.push(...kinds);
  }

  private async wait() {
    const latency =
      typeof this.options.latencyMs === 'function' ? this.options.latencyMs() : (this.options.latencyMs ?? 0);
    if (latency > 0) await new Promise((r) => setTimeout(r, latency));
  }

  private throwInjected() {
    const kind = this.injected.shift();
    if (!kind) return;
    const retryable = ['rate_limited', 'provider_error', 'timeout'].includes(kind);
    throw new LlmError(kind, `Injected ${kind}`, retryable);
  }

  async generateStructured(req: StructuredRequest<unknown>): Promise<LlmResult<unknown>> {
    return this.answer(
      req,
      (delegate) => delegate.generateStructured(req),
      () => stubFromSchema(req.jsonSchema),
    );
  }

  async generateText(req: TextRequest): Promise<LlmResult<string>> {
    return this.answer(
      req,
      (delegate) => delegate.generateText(req),
      () => '',
    ) as Promise<LlmResult<string>>;
  }

  private async answer(
    req: TextRequest,
    real: (delegate: LlmProvider) => Promise<LlmResult<unknown>>,
    stub: () => unknown,
  ): Promise<LlmResult<unknown>> {
    const started = Date.now();
    if (!this.options.replayPacing) await this.wait();
    this.throwInjected();
    const meta = req.meta;
    if (!meta) throw new Error('The fake provider needs request meta (prompt key, version, input)');
    const key = fixtureKey({
      promptKey: meta.promptKey,
      promptVersion: meta.promptVersion,
      input: meta.input,
      fileShas: fileShas(req.parts),
      anchor: meta.anchor ?? null,
    });
    const preview = JSON.stringify(normalizeForFixture(meta.input, meta.anchor ?? null)).slice(0, 300);

    // Record mode refreshes every answer; with `onlyMissing` it records only what has no recording yet,
    // so a new scenario is recorded without changing the answers others were checked against.
    // Recordings made before attachment sizes left the key (M16) are stored with them; older ones, before
    // the weekday rule (M13), under the legacy key.
    const sizedKey = fixtureKey({
      promptKey: meta.promptKey,
      promptVersion: meta.promptVersion,
      input: meta.input,
      fileShas: fileShas(req.parts),
      anchor: meta.anchor ?? null,
      keepSizes: true,
    });
    const legacyKey = fixtureKey({
      promptKey: meta.promptKey,
      promptVersion: meta.promptVersion,
      input: meta.input,
      fileShas: fileShas(req.parts),
      anchor: meta.anchor ?? null,
      legacy: true,
    });
    // Recordings are made on the canonical anchor. A demo reset on another day writes its emails and
    // documents with that day's dates ("Cargo ready: Sun 29 Nov"), which are hashed as written, so the
    // key with them moved back to the canonical day finds the recording too.
    const resetDays = meta.anchor
      ? Math.round((meta.anchor.getTime() - anchorNow(CANONICAL_ANCHOR).getTime()) / 86_400_000)
      : 0;
    const templatedKey =
      resetDays !== 0 && meta.anchor
        ? fixtureKey({
            promptKey: meta.promptKey,
            promptVersion: meta.promptVersion,
            input: shiftWrittenDates(meta.input, -resetDays, meta.anchor),
            fileShas: fileShas(req.parts),
            anchor: meta.anchor,
          })
        : key;
    // `written`: found with the written dates moved, so the answer's quotes of them move too.
    const keys: Array<[string, boolean]> = [
      [key, false],
      [sizedKey, false],
      [legacyKey, false],
      [templatedKey, true],
    ];
    const stored = async () => {
      const tried = new Set<string>();
      for (const [k, written] of keys) {
        if (tried.has(k)) continue;
        tried.add(k);
        const recording = await this.options.store.get(meta.promptKey, k);
        if (recording) return { recording, written };
      }
      // An attachment rendered on the reset day ("Valid until {{date+30}}") has other bytes and size, so no
      // key with its sha (or its size, for recordings before B267) matches: the one recording made on a
      // demo day whose input was the same once the dates are moved back, if exactly one.
      if (resetDays === 0 || !meta.anchor || !this.options.store.list) return null;
      const moved = JSON.stringify(
        normalizeForFixture(shiftWrittenDates(meta.input, -resetDays, meta.anchor), meta.anchor),
      );
      const same = (await this.options.store.list(meta.promptKey)).filter(
        (r) =>
          r.promptVersion === meta.promptVersion &&
          r.anchor &&
          JSON.stringify(withoutSizes(r.input)) === moved,
      );
      return same.length === 1 ? { recording: same[0]!, written: true } : null;
    };
    const existing = this.options.mode === 'record' && this.options.onlyMissing ? await stored() : null;
    if (this.options.mode === 'record' && !existing) {
      if (!this.options.delegate) throw new Error('Record mode needs a real provider');
      const result = await real(this.options.delegate);
      await this.options.store.put({
        promptKey: meta.promptKey,
        promptVersion: meta.promptVersion,
        key,
        inputPreview: preview,
        response: { data: result.data, rawText: result.rawText },
        usage: result.usage,
        model: result.model,
        recordedAt: (this.options.now?.() ?? new Date()).toISOString(),
        latencyMs: result.latencyMs,
        input: normalizeForFixture(meta.input, meta.anchor ?? null),
        ...(meta.anchor ? { anchor: meta.anchor.toISOString() } : {}),
        ...(Object.keys(clockOf(meta.input)).length ? { clock: clockOf(meta.input) } : {}),
      });
      return result;
    }

    const hit = await stored();
    const found = hit?.recording;
    const clocked = found?.clock ? withCurrentClock(found.response.data, found.clock, meta.input) : null;
    const recording = found?.clock && clocked === null ? null : found;
    if (recording) {
      // Recorded on another anchor (a demo reset on another day): its dates move by the days between.
      const days =
        recording.anchor && meta.anchor
          ? Math.round((meta.anchor.getTime() - new Date(recording.anchor).getTime()) / 86_400_000)
          : 0;
      const answer = clocked ?? recording.response.data;
      const data = shiftAnswerDates(
        answer,
        days,
        new Date(recording.anchor ?? Date.now()),
        null,
        hit?.written ?? false,
      );
      if (this.options.replayPacing) {
        const wait = pacedLatency(recording.latencyMs, this.options.replayPacing);
        await new Promise((r) => setTimeout(r, wait));
      }
      return {
        data,
        rawText:
          days === 0 && answer === recording.response.data
            ? recording.response.rawText
            : typeof data === 'string'
              ? data
              : JSON.stringify(data),
        usage: recording.usage,
        model: `fake:${recording.model}`,
        finishReason: 'STOP',
        latencyMs: Date.now() - started,
      };
    }
    if (this.options.mode === 'generic') {
      const data = stub();
      return {
        data,
        rawText: typeof data === 'string' ? data : JSON.stringify(data),
        usage: { inputTokens: 0, outputTokens: 0 },
        model: 'fake:generic',
        finishReason: 'STOP',
        latencyMs: Date.now() - started,
      };
    }
    if (this.options.missDir) {
      const path = join(this.options.missDir, meta.promptKey.replace(/[^a-z0-9._-]/gi, '_'), `${key}.json`);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(
        path,
        `${JSON.stringify({ promptKey: meta.promptKey, key, input: normalizeForFixture(meta.input, meta.anchor ?? null) }, null, 2)}\n`,
      );
    }
    throw new FixtureMissingError(meta.promptKey, key, preview);
  }

  /**
   * Embeddings: recorded per text (record mode asks the real provider for what is missing), replayed
   * offline, and deterministic pseudo-vectors for texts never recorded (tests; offline retrieval then
   * only finds recorded questions).
   */
  async embed(req: EmbedRequest) {
    const keyOf = (text: string) =>
      fixtureKey({
        promptKey: 'embed',
        promptVersion: 1,
        input: { text, dimensions: req.dimensions, taskType: req.taskType ?? 'document' },
      });
    const found = await Promise.all(req.texts.map((t) => this.options.store.get('embed', keyOf(t))));
    const missing = req.texts.filter((_, i) => !found[i]);
    if (this.options.mode === 'record' && missing.length > 0) {
      if (!this.options.delegate) throw new Error('Record mode needs a real provider');
      const real = await this.options.delegate.embed({ ...req, texts: missing });
      for (const [i, text] of missing.entries()) {
        const vector = real.vectors[i]!.map((x) => Math.round(x * 1e6) / 1e6);
        await this.options.store.put({
          promptKey: 'embed',
          promptVersion: 1,
          key: keyOf(text),
          inputPreview: text.slice(0, 120),
          response: { data: vector, rawText: '' },
          usage: { inputTokens: 0, outputTokens: 0 },
          model: real.model,
          recordedAt: (this.options.now?.() ?? new Date()).toISOString(),
        });
        found[req.texts.indexOf(text)] = {
          promptKey: 'embed',
          promptVersion: 1,
          key: keyOf(text),
          inputPreview: '',
          response: { data: vector, rawText: '' },
          usage: { inputTokens: 0, outputTokens: 0 },
          model: real.model,
          recordedAt: '',
        };
      }
    }
    const vectors = req.texts.map(
      (text, i) => (found[i]?.response.data as number[] | undefined) ?? pseudoVector(text, req.dimensions),
    );
    return { vectors, usage: { inputTokens: 0, outputTokens: 0 }, model: 'fake:embed', latencyMs: 0 };
  }
}

/** The same text always maps to the same unit vector (tests and texts never recorded). */
function pseudoVector(text: string, dimensions: number): number[] {
  const v = Array.from({ length: dimensions }, (_, i) => {
    let h = 2166136261 ^ i;
    for (let c = 0; c < text.length; c++) h = Math.imul(h ^ text.charCodeAt(c), 16777619);
    return ((h >>> 0) / 4294967295) * 2 - 1;
  });
  const norm = Math.hypot(...v) || 1;
  return v.map((x) => x / norm);
}
