import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { PROMPT_FILES } from './catalog.gen';
import { isPromptKey, PROMPTS, type PromptKey } from './definitions';

// The prompt registry (06-ai-layer §7.1): every version of every prompt, validated at load. Exactly
// one active version per key; versions are immutable files, so ai_calls.prompt_version stays meaningful.

const FrontMatter = z.object({
  key: z.string(),
  version: z.number().int().positive(),
  tier: z.enum(['fast', 'smart']),
  schema: z.string(),
  inputSchema: z.string(),
  temperature: z.number().min(0).max(2),
  priority: z.enum(['high', 'low']),
  escalateTo: z.enum(['smart']).nullable(),
  confidenceThreshold: z.number().min(0).max(1),
  memory: z.object({ maxExamples: z.number().int().min(0), maxRules: z.number().int().min(0) }),
  status: z.enum(['active', 'draft', 'retired']),
  changelog: z.string(),
  providers: z.array(z.string()).optional(),
});

export interface PromptVersion extends z.infer<typeof FrontMatter> {
  key: PromptKey;
  system: string;
  instructions: string;
  outputNotes: string;
  path: string;
}

function section(body: string, title: string): string {
  const match = new RegExp(`^## ${title}\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, 'm').exec(body);
  return match ? match[1]!.trim() : '';
}

export function parsePromptFile(path: string, text: string): PromptVersion {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (!match) throw new Error(`${path}: missing front-matter`);
  const meta = FrontMatter.parse(parseYaml(match[1]!));
  if (!isPromptKey(meta.key)) throw new Error(`${path}: unknown prompt key ${meta.key}`);
  const def = PROMPTS[meta.key];
  if (meta.schema !== def.outputName)
    throw new Error(`${path}: schema ${meta.schema} is not ${def.outputName}`);
  if (meta.inputSchema !== def.inputName) {
    throw new Error(`${path}: inputSchema ${meta.inputSchema} is not ${def.inputName}`);
  }
  if (!path.startsWith(`${meta.key}/v${meta.version}.md`)) {
    throw new Error(`${path}: file name must be ${meta.key}/v${meta.version}.md`);
  }
  const body = match[2]!;
  const system = section(body, 'System');
  if (!system) throw new Error(`${path}: the System section is empty`);
  return {
    ...meta,
    key: meta.key,
    system,
    instructions: section(body, 'Instructions'),
    outputNotes: section(body, 'Output notes'),
    path,
  };
}

export class PromptRegistry {
  private readonly versions = new Map<string, PromptVersion[]>();

  constructor(files: ReadonlyArray<{ path: string; text: string }> = PROMPT_FILES) {
    for (const file of files) {
      const prompt = parsePromptFile(file.path, file.text);
      this.versions.set(prompt.key, [...(this.versions.get(prompt.key) ?? []), prompt]);
    }
    for (const [key, list] of this.versions) {
      const active = list.filter((p) => p.status === 'active');
      if (active.length !== 1)
        throw new Error(`${key}: expected exactly one active version, found ${active.length}`);
    }
  }

  /** The active version, or a given version (replay and eval may run drafts and retired ones). */
  get(key: PromptKey, version?: number): PromptVersion {
    const list = this.versions.get(key) ?? [];
    const found =
      version === undefined
        ? list.find((p) => p.status === 'active')
        : list.find((p) => p.version === version);
    if (!found) throw new Error(`No ${version === undefined ? 'active' : `v${version}`} prompt for ${key}`);
    return found;
  }

  versionsOf(key: PromptKey): PromptVersion[] {
    return [...(this.versions.get(key) ?? [])].sort((a, b) => a.version - b.version);
  }

  keys(): PromptKey[] {
    return [...this.versions.keys()] as PromptKey[];
  }
}

let shared: PromptRegistry | undefined;
export function promptRegistry(): PromptRegistry {
  shared ??= new PromptRegistry();
  return shared;
}
