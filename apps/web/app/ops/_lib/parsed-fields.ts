// A model's parsed output as rows (design/screens/OpsAiCall "Parsed output"): one per top-level field, its
// value in short JSON and the quote it came with. Extractions carry `{ value, evidence }` (06 §5); other
// shapes show their JSON and no quote.

export interface ParsedField {
  field: string;
  value: string;
  evidence: string | null;
  confidence: number | null;
}

const short = (value: unknown): string => {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return value;
  const text = JSON.stringify(value);
  return text.length > 160 ? `${text.slice(0, 157)}…` : text;
};

function quoteOf(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const o = value as Record<string, unknown>;
  const quote = o.evidence ?? o.sourceQuote ?? o.quote;
  return typeof quote === 'string' ? quote : null;
}

export function parsedFields(output: unknown): ParsedField[] {
  if (!output || typeof output !== 'object' || Array.isArray(output)) return [];
  return Object.entries(output as Record<string, unknown>).map(([field, raw]) => {
    const evidence = quoteOf(raw);
    const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
    // `{ value, evidence, confidence }`: the value alone; anything else whole, without its quote.
    const value =
      o && 'value' in o
        ? short(o.value)
        : o && evidence !== null
          ? short(
              Object.fromEntries(
                Object.entries(o).filter(
                  ([k]) => !['evidence', 'sourceQuote', 'quote', 'confidence'].includes(k),
                ),
              ),
            )
          : short(raw);
    return {
      field,
      value,
      evidence,
      confidence: o && typeof o.confidence === 'number' ? o.confidence : null,
    };
  });
}
