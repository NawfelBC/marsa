import { z } from 'zod';

// Response schemas are zod (06 §3). Gemini accepts a subset of JSON Schema in `responseJsonSchema`:
// $defs/$ref, type, format, title, description, enum, items, prefixItems, min/maxItems, minimum,
// maximum, anyOf/oneOf, properties, additionalProperties, required. Everything else is dropped here,
// and `const` becomes a one-value enum. Validation is still done by zod on the answer.

const KEEP = new Set([
  '$defs',
  '$ref',
  '$id',
  '$anchor',
  'type',
  'format',
  'title',
  'description',
  'enum',
  'items',
  'prefixItems',
  'minItems',
  'maxItems',
  'minimum',
  'maximum',
  'anyOf',
  'oneOf',
  'properties',
  'additionalProperties',
  'required',
]);

const FORMATS = new Set(['date', 'date-time', 'time', 'duration']);

function clean(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(clean);
  if (node === null || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (key === 'const') {
      out.enum = [value];
      continue;
    }
    if (!KEEP.has(key)) continue;
    if (key === 'format' && (typeof value !== 'string' || !FORMATS.has(value))) continue;
    // zod's .int() bounds (±2^53-1) say nothing to the model and only make the schema heavier.
    if ((key === 'minimum' || key === 'maximum') && Math.abs(Number(value)) >= Number.MAX_SAFE_INTEGER)
      continue;
    if (key === 'properties' || key === '$defs') {
      out[key] = Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, clean(v)]),
      );
      continue;
    }
    out[key] = clean(value);
  }
  return out;
}

/** The provider-compatible JSON schema of a zod response schema. */
export function toProviderJsonSchema(schema: z.ZodType): Record<string, unknown> {
  // Schemas used more than once (a field with its evidence, a party) become $defs, which keeps large
  // extraction schemas within what Gemini accepts.
  const json = z.toJSONSchema(schema, {
    target: 'draft-2020-12',
    io: 'output',
    unrepresentable: 'any',
    reused: 'ref',
  });
  return clean(json) as Record<string, unknown>;
}
