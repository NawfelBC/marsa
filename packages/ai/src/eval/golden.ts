import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { LlmFile } from '../provider/types';
import type { FieldExpectation } from './scorers';

// Golden cases on disk (packages/fixtures/golden/<promptKey>/<caseId>/) and from the console (eval_cases).

const Expectation = z.object({
  value: z.unknown(),
  scorer: z.enum([
    'exact',
    'normalizedId',
    'numeric',
    'fuzzyText',
    'setMatch',
    'language',
    'contains',
    'overlap',
    'mapping',
    'box',
  ]),
  critical: z.boolean().optional(),
  tolerance: z.object({ absolute: z.number().optional(), relative: z.number().optional() }).optional(),
});

export const Expected = z.object({
  fields: z.record(z.string(), Expectation),
  tags: z.array(z.string()).default([]),
});

export interface GoldenCase {
  id: string;
  input: unknown;
  fields: Record<string, FieldExpectation>;
  tags: string[];
  source: 'repo' | 'console';
  /** Input files (a document to read), from the case's `files/` folder in name order. */
  files?: LlmFile[];
}

const MIME: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

function caseFiles(dir: string): LlmFile[] | undefined {
  const filesDir = join(dir, 'files');
  if (!existsSync(filesDir)) return undefined;
  return readdirSync(filesDir)
    .sort()
    .map((name) => {
      const bytes = new Uint8Array(readFileSync(join(filesDir, name)));
      return {
        fileId: `golden:${name}`,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        mimeType: MIME[name.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream',
        bytes: async () => bytes,
      };
    });
}

/** The golden-set root: packages/fixtures/golden in the workspace. */
export function goldenRoot(recordingsDir: string): string {
  return join(recordingsDir, '..', 'golden');
}

export function goldenSuites(root: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root)
    .filter((name) => statSync(join(root, name)).isDirectory())
    .sort();
}

export function loadGoldenSuite(root: string, promptKey: string): GoldenCase[] {
  const dir = join(root, promptKey);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => statSync(join(dir, name)).isDirectory())
    .sort()
    .map((id) => {
      const read = (file: string) => JSON.parse(readFileSync(join(dir, id, file), 'utf8')) as unknown;
      const expected = Expected.parse(read('expected.json'));
      return {
        id,
        input: read('input.json'),
        fields: expected.fields,
        tags: expected.tags,
        source: 'repo' as const,
        files: caseFiles(join(dir, id)),
      };
    });
}

/**
 * The model's value for an expected field: a dot path into the output. `*` maps over a list
 * (`containers.*.number.value` → every container number). For a list of objects with a `value`
 * (references), the list of values.
 */
export function actualValue(output: unknown, path: string): unknown {
  const walk = (current: unknown, keys: string[]): unknown => {
    if (keys.length === 0) return current;
    const [key, ...rest] = keys as [string, ...string[]];
    if (key === '*') return Array.isArray(current) ? current.map((item) => walk(item, rest)) : undefined;
    if (current === null || typeof current !== 'object') return undefined;
    return walk((current as Record<string, unknown>)[key], rest);
  };
  // "body#lang", "body#refs": several expectations on one field, the label after # ignored.
  const current = walk(output, path.split('#')[0]!.split('.'));
  if (Array.isArray(current) && current.every((v) => v && typeof v === 'object' && 'value' in v)) {
    return current.map((v) => (v as { value: unknown }).value);
  }
  return current;
}

/** Fields a person checks in a draft expectation: free text (summaries, notes) and confidence are not scored. */
const UNSCORED = new Set(['summary', 'notes', 'confidence']);

/**
 * A first expected.json from a model output, for the operator to correct ("Add to golden set"): lists of
 * references are compared as sets, everything else exactly; the classification and references are critical.
 */
export function draftExpectation(output: unknown): {
  fields: Record<string, FieldExpectation>;
  tags: string[];
} {
  const fields: Record<string, FieldExpectation> = {};
  if (output && typeof output === 'object') {
    for (const [key, value] of Object.entries(output)) {
      if (UNSCORED.has(key)) continue;
      if (Array.isArray(value)) {
        fields[key] = {
          value: value.map((v) =>
            v && typeof v === 'object' && 'value' in v ? (v as { value: unknown }).value : v,
          ),
          scorer: 'setMatch',
          critical: true,
        };
      } else if (value === null || typeof value !== 'object') {
        fields[key] = { value, scorer: 'exact', ...(key === 'classification' ? { critical: true } : {}) };
      }
    }
  }
  return { fields, tags: [] };
}
