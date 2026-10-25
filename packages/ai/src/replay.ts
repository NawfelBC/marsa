import { newTraceId } from '@marsa/core/trace';
import type { CrewRoleKey } from '@marsa/core/crew';
import { z } from 'zod';
import { callAi, type AiOutcome, type AiRuntime } from './call';
import { isPromptKey, type PromptKey } from './prompts/definitions';
import type { LlmFile, Tier } from './provider/types';

// Replay (07 §4.3): the same input and files on another prompt version, model, tier or provider. The
// result is a new ai_calls row (subject "replay", replayOf the original) in its own trace; nothing else
// changes.

const LoggedInput = z.object({
  promptInput: z.unknown(),
  files: z
    .array(
      z.object({
        fileId: z.string(),
        sha256: z.string(),
        mimeType: z.string(),
        pageRange: z.tuple([z.number(), z.number()]).nullable(),
      }),
    )
    .default([]),
  memoryScope: z
    .object({
      organizationId: z.string().nullish(),
      lane: z.string().nullish(),
      docType: z.string().nullish(),
    })
    .default({}),
});

export interface ReplaySource {
  id: string;
  tenantId: string | null;
  crewRoleKey: CrewRoleKey | null;
  promptKey: string;
  input: unknown;
}

export interface ReplayOptions {
  promptVersion?: number;
  model?: string;
  tier?: Tier;
  provider?: 'gemini' | 'fake';
  /** Loads a stored file's bytes for the provider (storage + files table in the app). */
  loadFile: (fileId: string) => Promise<Uint8Array | null>;
}

export type ReplayResult =
  { ok: true; outcome: AiOutcome<unknown>; traceId: string } | { ok: false; reason: string };

export async function replayAiCall(
  runtime: AiRuntime,
  source: ReplaySource,
  options: ReplayOptions,
): Promise<ReplayResult> {
  if (!isPromptKey(source.promptKey)) return { ok: false, reason: `Unknown prompt ${source.promptKey}` };
  const logged = LoggedInput.safeParse(source.input);
  if (!logged.success || logged.data.promptInput === undefined) {
    return {
      ok: false,
      reason: 'This call was recorded without its structured input and cannot be replayed',
    };
  }
  if (options.promptVersion !== undefined) {
    const versions = runtime.registry.versionsOf(source.promptKey).map((v) => v.version);
    if (!versions.includes(options.promptVersion)) {
      return { ok: false, reason: `Version ${options.promptVersion} of ${source.promptKey} does not exist` };
    }
  }
  const files: LlmFile[] = [];
  for (const f of logged.data.files) {
    const bytes = await options.loadFile(f.fileId);
    if (!bytes) return { ok: false, reason: `File ${f.fileId} is no longer stored` };
    files.push({
      fileId: f.fileId,
      sha256: f.sha256,
      mimeType: f.mimeType,
      bytes: async () => bytes,
      ...(f.pageRange ? { pageRange: f.pageRange } : {}),
    });
  }
  const traceId = newTraceId();
  const key: PromptKey = source.promptKey;
  let outcome: AiOutcome<unknown>;
  try {
    outcome = await callAi(runtime, {
      ctx: { tenantId: source.tenantId, traceId, crewRoleKey: source.crewRoleKey },
      promptKey: key,
      // Validated again by callAi against the prompt's input schema.
      input: logged.data.promptInput as never,
      files,
      memoryScope: logged.data.memoryScope,
      subject: { type: 'replay', id: source.id },
      replayOfId: source.id,
      overrides: {
        promptVersion: options.promptVersion,
        model: options.model,
        tier: options.tier,
        provider: options.provider,
      },
    });
  } catch (err) {
    // A missing recording (offline, another version) or an unconfigured provider is a message for the
    // operator, not a crash.
    return { ok: false, reason: err instanceof Error ? err.message : 'The replay failed' };
  }
  return { ok: true, outcome, traceId };
}
