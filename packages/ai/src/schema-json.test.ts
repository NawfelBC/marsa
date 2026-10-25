import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { toProviderJsonSchema } from './schema-json';

describe('toProviderJsonSchema', () => {
  it('keeps the supported keywords, drops the rest, and turns const into enum', () => {
    const schema = z.object({
      kind: z.enum(['quote_request', 'other']),
      ref: z
        .string()
        .regex(/^KCS-\d+$/)
        .nullable(),
      when: z.iso.date().nullable(),
      email: z.email().nullable(),
      confidence: z.number().min(0).max(1),
      version: z.literal(1),
      tags: z.array(z.string()).max(5),
    });
    const json = toProviderJsonSchema(schema);
    const text = JSON.stringify(json);
    expect(text).not.toContain('pattern');
    expect(text).not.toContain('$schema');
    expect(text).not.toContain('"format":"email"');
    expect(text).toContain('"format":"date"');
    const props = (json.properties ?? {}) as Record<string, Record<string, unknown>>;
    expect(props.kind!.enum).toEqual(['quote_request', 'other']);
    expect(props.version!.enum).toEqual([1]);
    expect(props.confidence).toMatchObject({ minimum: 0, maximum: 1 });
    expect(props.tags).toMatchObject({ type: 'array', maxItems: 5 });
    expect(json.required).toEqual(['kind', 'ref', 'when', 'email', 'confidence', 'version', 'tags']);
    expect(JSON.stringify(props.ref)).toContain('"type":"null"');
  });
});
