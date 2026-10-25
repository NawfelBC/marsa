import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs script without types
import { renderCatalog } from '../../scripts/build-prompts.mjs';
import { PROMPTS } from './definitions';
import { parsePromptFile, PromptRegistry } from './registry';

// v1 is retired since v2 (M5); the synthetic registries below use its text as an active version.
const v1 = readFileSync(new URL('../../prompts/message.classify/v1.md', import.meta.url), 'utf8').replace(
  'status: retired',
  'status: active',
);

describe('prompt registry (06 §7)', () => {
  it('the generated catalog matches the prompt files (run prompts:build)', () => {
    expect(readFileSync(new URL('./catalog.gen.ts', import.meta.url), 'utf8')).toBe(renderCatalog());
  });

  it('loads every prompt with a defined key, and one active version each', () => {
    const registry = new PromptRegistry();
    expect(registry.keys().sort()).toEqual(Object.keys(PROMPTS).sort());
    const p = registry.get('message.classify');
    expect(p).toMatchObject({ version: 2, tier: 'fast', priority: 'high', temperature: 0 });
    expect(registry.get('message.classify', 1).status).toBe('retired');
    expect(p.system).toContain('classify it');
    expect(p.instructions).toContain('quote_request');
    expect(p.outputNotes).toContain('Confidence');
  });

  it('refuses bad files', () => {
    expect(() => parsePromptFile('x/v1.md', 'no front matter')).toThrow(/front-matter/);
    expect(() => parsePromptFile('message.classify/v2.md', v1)).toThrow(/file name/);
    expect(() =>
      parsePromptFile('message.classify/v1.md', v1.replace('schema: MessageClassification', 'schema: Other')),
    ).toThrow(/schema Other/);
    expect(() => parsePromptFile('nope/v1.md', v1.replace('key: message.classify', 'key: nope'))).toThrow(
      /unknown prompt key/,
    );
    const draft = v1.replace('status: active', 'status: draft');
    expect(() => new PromptRegistry([{ path: 'message.classify/v1.md', text: draft }])).toThrow(
      /exactly one active/,
    );
    const two = [
      { path: 'message.classify/v1.md', text: v1 },
      { path: 'message.classify/v2.md', text: v1.replace('version: 1', 'version: 2') },
    ];
    expect(() => new PromptRegistry(two)).toThrow(/exactly one active/);
  });

  it('serves older versions for replay', () => {
    const files = [
      { path: 'message.classify/v1.md', text: v1.replace('status: active', 'status: retired') },
      { path: 'message.classify/v2.md', text: v1.replace('version: 1', 'version: 2') },
    ];
    const registry = new PromptRegistry(files);
    expect(registry.get('message.classify').version).toBe(2);
    expect(registry.get('message.classify', 1).status).toBe('retired');
    expect(registry.versionsOf('message.classify').map((p) => p.version)).toEqual([1, 2]);
    expect(() => registry.get('message.classify', 9)).toThrow(/No v9/);
  });
});
