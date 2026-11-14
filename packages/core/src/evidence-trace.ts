import { formatMoney, formatNumber } from './format';

// "Where every number came from" (FEATURES-WOW §8, §2): the numbers of a drafted reply linked to the
// stored evidence they came from (the phrase in the customer's email, the chargeable-weight working, the
// rate-sheet row, the margin rule, the local charge). Built by code from what was stored with the draft;
// a number without evidence is never linked, and the count says so ("8 of 9 traced").

export type TraceSourceKind = 'email' | 'calc' | 'rate' | 'rule' | 'charge' | 'customer';

export interface TraceRow {
  id: string;
  text: string;
  /** The value shown on the right of a row ("AED 9.20 / kg"). */
  value?: string;
  /** Inside `text`, the exact phrase to light (an email's "420 kg"). */
  phrase?: string;
}

export interface TraceSource {
  id: string;
  kind: TraceSourceKind;
  label: string;
  rows: TraceRow[];
  href?: string;
}

export interface TraceItem {
  id: string;
  /** The number as the draft writes it ("AED 5,816", "480 kg", "31 October"). */
  text: string;
  sourceId: string;
  rowId: string;
  /** "Gross weight from Hassan's email" (code's words, for the trace line). */
  note: string;
}

/** Numbers as a reader sees them: digit runs with their separators ("5,816", "1.85", "120x80x100"). */
const NUMBER = /\d[\d,.]*(?:\s*[x×]\s*\d[\d,.]*)*/g;

export interface Segment {
  text: string;
  traceId?: string;
}

/**
 * The draft split into plain text and marked numbers: each trace marks its first occurrence not already
 * marked. Items whose text is not in the draft are left out (the draft may have been edited).
 */
export function draftSegments(body: string, items: TraceItem[]): Segment[] {
  const marks: Array<{ start: number; end: number; id: string }> = [];
  for (const item of [...items].sort((a, b) => b.text.length - a.text.length)) {
    let from = 0;
    for (;;) {
      const at = body.indexOf(item.text, from);
      if (at < 0) break;
      const end = at + item.text.length;
      // Whole words only: "16 kg" must not mark inside "116 kg".
      const before = at === 0 ? '' : body[at - 1]!;
      const after = body[end] ?? '';
      const clear = !/[\d.,]/.test(before) && !/\d/.test(after);
      if (clear && !marks.some((m) => at < m.end && end > m.start)) {
        marks.push({ start: at, end, id: item.id });
        break;
      }
      from = at + 1;
    }
  }
  marks.sort((a, b) => a.start - b.start);
  const out: Segment[] = [];
  let i = 0;
  for (const m of marks) {
    if (m.start > i) out.push({ text: body.slice(i, m.start) });
    out.push({ text: body.slice(m.start, m.end), traceId: m.id });
    i = m.end;
  }
  if (i < body.length) out.push({ text: body.slice(i) });
  return out;
}

/** "n of m traced": every number in the draft counts; a number is traced when a mark covers it. */
export function tracedCount(segments: Segment[]): { traced: number; total: number } {
  let traced = 0;
  let total = 0;
  for (const s of segments) {
    const n = s.text.match(NUMBER)?.length ?? 0;
    total += n;
    if (s.traceId) traced += n;
  }
  return { traced, total };
}

export interface QuoteTraceInput {
  currency: string;
  request: { fromName: string | null; bodyText: string | null } | null;
  /** The extraction's fields with their evidence quotes (`quotes.extracted_evidence`: { value, quote }). */
  evidence: Record<string, { value?: unknown; quote?: string | null } | undefined>;
  chargeable: { kg: number; working: string } | null;
  options: Array<{
    id: string;
    label: string;
    routing: string;
    transitDays: number | null;
    totalMinor: number;
    markupPercent: number;
    rateRefs: string[];
    lines: Array<{ code: string; label: string; costMinor: number }>;
  }>;
  rates: Array<{ id: string; lane: string; price: string; validTo: string; sheet: string | null }>;
  validUntil: string | null;
  margin: { label: string; floorPercent: number | null } | null;
  localCharges: Array<{ code: string; name: string; amount: string }>;
  customer: {
    name: string;
    quotesThisYear: number;
    won: number;
    wonPercent: number | null;
    usuallyPicks: string;
  } | null;
}

const longDate = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
    new Date(`${iso}T12:00:00Z`),
  );
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const weekday = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));

/** The sources and traced numbers of a quote draft, from what was stored with it. */
export function quoteTraces(q: QuoteTraceInput): { sources: TraceSource[]; items: TraceItem[] } {
  const sources: TraceSource[] = [];
  const items: TraceItem[] = [];
  const from = q.request?.fromName ?? 'the customer';

  // The customer's email: the lines that hold the phrases the crew used.
  const body = q.request?.bodyText ?? '';
  const phrases = Object.entries(q.evidence)
    .map(([field, f]) => ({ field, quote: f?.quote ?? null, value: f?.value }))
    .filter(
      (p): p is { field: string; quote: string; value: unknown } => !!p.quote && body.includes(p.quote),
    );
  if (phrases.length > 0) {
    sources.push({
      id: 'email',
      kind: 'email',
      label: `Original request · ${from}`,
      rows: phrases.map((p) => ({ id: `email:${p.field}`, text: p.quote, phrase: p.quote })),
    });
    const weight = phrases.find((p) => p.field === 'grossWeight');
    const unit =
      typeof q.evidence.grossWeightUnit?.value === 'string' ? q.evidence.grossWeightUnit.value : 'kg';
    const weightText =
      typeof weight?.value === 'number' && unit === 'kg'
        ? `${formatNumber(weight.value)} kg`
        : typeof weight?.value === 'string' && /\d/.test(weight.value)
          ? weight.value
          : null;
    if (weight && weightText)
      items.push({
        id: 'gross',
        text: weightText,
        sourceId: 'email',
        rowId: 'email:grossWeight',
        note: `Gross weight from ${from}'s email`,
      });
    const ready = phrases.find((p) => p.field === 'readyDate');
    const readyDay =
      typeof ready?.value === 'string'
        ? /^\d{4}-\d{2}-\d{2}$/.test(ready.value)
          ? weekday(ready.value)
          : (WEEKDAYS.find((d) => d.slice(0, 3) === (ready.value as string).slice(0, 3)) ?? null)
        : null;
    if (ready && readyDay)
      items.push({
        id: 'ready',
        text: readyDay,
        sourceId: 'email',
        rowId: 'email:readyDate',
        note: `Ready date from ${from}'s email`,
      });
  }

  if (q.chargeable) {
    sources.push({
      id: 'calc',
      kind: 'calc',
      label: 'Chargeable weight · computed by Marsa',
      rows: [{ id: 'calc:kg', text: q.chargeable.working, value: `${formatNumber(q.chargeable.kg)} kg` }],
    });
    items.push({
      id: 'chargeable',
      text: `${formatNumber(q.chargeable.kg)} kg`,
      sourceId: 'calc',
      rowId: 'calc:kg',
      // From what the working shows (B282): the dimensions, or the actual weight when it is the heavier
      // or no sizes were given.
      note: q.chargeable.working.includes('÷')
        ? /actual/.test(q.chargeable.working)
          ? 'Chargeable weight: the actual weight, heavier than the volume weight'
          : 'Chargeable weight computed from the dimensions'
        : 'Chargeable weight: the actual weight (no dimensions given)',
    });
  }

  if (q.rates.length > 0) {
    const sheet = q.rates.find((r) => r.sheet)?.sheet ?? 'Rate sheet';
    sources.push({
      id: 'rates',
      kind: 'rate',
      label: sheet,
      rows: [
        ...q.rates.map((r) => ({ id: `rate:${r.id}`, text: r.lane, value: r.price })),
        ...(q.validUntil ? [{ id: 'rate:valid', text: 'Valid until', value: longDate(q.validUntil) }] : []),
      ],
    });
    for (const o of q.options) {
      const rate = q.rates.find((r) => o.rateRefs.includes(r.id));
      if (!rate) continue;
      items.push({
        id: `total:${o.id}`,
        text: formatMoney(o.totalMinor, q.currency),
        sourceId: 'rates',
        rowId: `rate:${rate.id}`,
        note: `${o.label.split(' · ')[0]}: ${rate.price} × the chargeable weight, plus surcharges, local charges and margin`,
      });
      if (o.transitDays !== null)
        items.push({
          id: `transit:${o.id}`,
          text: `${o.transitDays} ${o.transitDays === 1 ? 'day' : 'days'}`,
          sourceId: 'rates',
          rowId: `rate:${rate.id}`,
          note: `Transit time on the rate sheet (${o.routing})`,
        });
    }
    if (q.validUntil)
      items.push({
        id: 'valid',
        text: longDate(q.validUntil),
        sourceId: 'rates',
        rowId: 'rate:valid',
        note: 'The rates’ end date (the quote never outlives them)',
      });
  }

  if (q.margin) {
    // One percentage for the rule only when every option was priced with it; otherwise none is traced.
    const pcts = [...new Set(q.options.map((o) => o.markupPercent))];
    const pct = pcts.length === 1 ? pcts[0] : undefined;
    sources.push({
      id: 'margin',
      kind: 'rule',
      label: 'Margin rule',
      rows: [
        {
          id: 'margin:rule',
          text: q.margin.label,
          ...(pct !== undefined ? { value: `${formatNumber(pct)}%` } : {}),
        },
      ],
    });
    if (pct !== undefined)
      items.push({
        id: 'margin',
        text: `${formatNumber(pct)}%`,
        sourceId: 'margin',
        rowId: 'margin:rule',
        note:
          q.margin.floorPercent !== null
            ? `Margin rule, above the ${q.margin.floorPercent}% floor`
            : 'Margin rule',
      });
  }

  if (q.localCharges.length > 0)
    sources.push({
      id: 'charges',
      kind: 'charge',
      label: 'Local charges',
      rows: q.localCharges.map((c) => ({ id: `charge:${c.code}`, text: c.name, value: c.amount })),
    });

  if (q.customer)
    sources.push({
      id: 'customer',
      kind: 'customer',
      label: `Customer · ${q.customer.name}`,
      rows: [
        {
          id: 'customer:history',
          text: `${q.customer.quotesThisYear} quotes this year · won ${q.customer.won}${q.customer.wonPercent !== null ? ` (${q.customer.wonPercent}%)` : ''}`,
        },
        ...(q.customer.usuallyPicks !== 'no_history'
          ? [{ id: 'customer:pick', text: `Usually picks the ${q.customer.usuallyPicks} option` }]
          : []),
      ],
    });
  return { sources, items };
}
