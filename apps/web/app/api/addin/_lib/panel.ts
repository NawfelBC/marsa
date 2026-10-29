import type { Mode } from '@marsa/core/enums';
import { formatAmount, formatMoney } from '@marsa/core/format';
import { clockTime } from '@marsa/core/metrics';
import { localDateString } from '@marsa/core/time';
import { CLASSIFICATION_LABEL, NOT_FOR_THE_CREW } from '@marsa/core/inbound';

// What the Outlook task pane shows (02 §2.15, OutlookPanel mockup), built on the server so the pane
// only lays it out. Pure, tested without a database.

export interface PanelQuote {
  quoteId: string;
  number: string;
  crewLine: string;
  title: string;
  customerLine: string;
  fields: Array<{ label: string; value: string; accent?: boolean }>;
  options: Array<{ id: string; label: string; margin: string; total: string; recommended: boolean }>;
  checks: Array<{ result: 'pass' | 'warn' | 'fail'; message: string }>;
  draft: string | null;
  approval: { id: string; status: string } | null;
}

export interface AddinPanel {
  state: 'known';
  message: {
    id: string;
    label: string;
    subject: string | null;
    nothingForCrew: boolean;
    /** "This email · Hassan Al Majid · 09:41" and its opening words. */
    from: string | null;
    when: string | null;
    snippet: string | null;
  };
  shipment: { ref: string; title: string; stage: string } | null;
  quote: PanelQuote | null;
  documents: Array<{ filename: string; types: string[] }>;
  /** The shipment's open checks (emails that are not quotes: 02 §2.15 compact view). */
  checks: Array<{ result: 'pass' | 'warn' | 'fail'; message: string }>;
  managers: Array<{ id: string; name: string }>;
}

export interface QuoteInput {
  id: string;
  number: string;
  mode: Mode | null;
  originCode: string | null;
  destinationCode: string | null;
  originName?: string | null;
  destinationName?: string | null;
  customerName: string | null;
  cargo: Record<string, unknown>;
  chargeableWeightKg: number | string | null;
  options: Array<Record<string, unknown>>;
}

const DAY = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
const MODE_WORD: Record<string, string> = { air: 'Air', sea_fcl: 'Sea', sea_lcl: 'Sea', road: 'Road' };
const plural = (n: number, word: string) =>
  n === 1 ? word.replace(/s$/, '') : word.endsWith('s') ? word : `${word}s`;

export function quotePanel(
  q: QuoteInput,
  input: {
    approval: {
      id: string;
      status: string;
      payload: Record<string, unknown>;
      confidence: number | null;
      createdAt: Date;
    } | null;
    receivedAt: Date | null;
    checks: Array<{ result: string; message: string }>;
  },
): PanelQuote {
  const cargo = q.cargo as {
    pieces?: number | null;
    packageType?: string | null;
    commodity?: string | null;
    readyDate?: string | null;
  };
  const drafted =
    input.approval && input.receivedAt
      ? Math.max(1, Math.round((input.approval.createdAt.getTime() - input.receivedAt.getTime()) / 1000))
      : null;
  const fields: PanelQuote['fields'] = [];
  if (cargo.pieces)
    fields.push({
      label: 'Pieces',
      value: `${cargo.pieces} ${plural(cargo.pieces, cargo.packageType ?? 'pieces')}`,
    });
  if (q.chargeableWeightKg !== null && q.chargeableWeightKg !== undefined)
    fields.push({
      label: 'Chargeable',
      value: `${Number(q.chargeableWeightKg).toLocaleString('en-US')} kg`,
      accent: true,
    });
  if (cargo.commodity)
    fields.push({
      label: 'Commodity',
      value: cargo.commodity.charAt(0).toUpperCase() + cargo.commodity.slice(1),
    });
  if (cargo.readyDate)
    fields.push({
      label: 'Ready',
      value: DAY.format(new Date(`${cargo.readyDate}T00:00:00Z`)).replace(',', ''),
    });
  const message = input.approval?.payload.message as { body?: unknown } | undefined;
  return {
    quoteId: q.id,
    number: q.number,
    crewLine:
      drafted === null
        ? 'Pricing Officer'
        : `Pricing Officer · drafted in ${drafted < 60 ? `${drafted} s` : `${Math.round(drafted / 60)} min`}`,
    // The decision page's words: "Air freight, Dubai → Frankfurt".
    title: `${q.mode ? `${MODE_WORD[q.mode] ?? ''} freight, ` : ''}${q.originName ?? q.originCode?.slice(2) ?? '?'} → ${q.destinationName ?? q.destinationCode?.slice(2) ?? '?'}`,
    customerLine: [
      q.customerName,
      input.approval?.confidence ? `confidence ${Math.round(input.approval.confidence * 100)}%` : null,
    ]
      .filter(Boolean)
      .join(' · '),
    fields,
    options: q.options.map((o) => {
      const currency = String(o.currency ?? 'AED');
      const marginMinor = Number(o.marginMinor ?? 0);
      const costMinor = Number(o.costMinor ?? 0);
      // Markup on cost (D2): stored on new options, worked out from margin and cost on older ones.
      const markup =
        typeof o.markupPercent === 'number'
          ? o.markupPercent
          : costMinor > 0
            ? (marginMinor / costMinor) * 100
            : 0;
      return {
        id: String(o.id),
        // "Option B · via Doha, 2 days" reads "B · Via Doha, 2 days" in the pane's list.
        label: String(o.label ?? o.id)
          .replace(/^Option\s+/, '')
          .replace(/· (\p{Ll})/u, (_, c: string) => `· ${c.toUpperCase()}`),
        margin: `Margin ${formatAmount(marginMinor, currency)} · ${Math.round(markup)}%`,
        total: formatMoney(Number(o.totalMinor ?? 0), currency, { decimals: 'auto' }),
        recommended: o.recommended === true,
      };
    }),
    checks: input.checks.map((c) => ({
      result: c.result === 'fail' ? 'fail' : c.result === 'warn' ? 'warn' : 'pass',
      message: c.message,
    })),
    draft: typeof message?.body === 'string' ? message.body : null,
    approval: input.approval ? { id: input.approval.id, status: input.approval.status } : null,
  };
}

export function messageHeader(
  m: {
    id: string;
    classification: string | null;
    subject: string | null;
    fromName?: string | null;
    fromAddress?: string | null;
    receivedAt?: Date | null;
    bodyText?: string | null;
  },
  at?: { now: Date; timeZone: string },
) {
  const classification = m.classification ?? 'other';
  const received = m.receivedAt ?? null;
  return {
    id: m.id,
    label: CLASSIFICATION_LABEL[classification] ?? 'Email',
    subject: m.subject,
    nothingForCrew: NOT_FOR_THE_CREW.includes(classification),
    from: m.fromName?.trim() || m.fromAddress || null,
    // Today's email shows its clock time, an older one its day.
    when:
      received && at
        ? localDateString(received, at.timeZone) === localDateString(at.now, at.timeZone)
          ? clockTime(received, at.timeZone)
          : new Intl.DateTimeFormat('en-GB', {
              weekday: 'short',
              day: 'numeric',
              month: 'short',
              timeZone: at.timeZone,
            })
              .format(received)
              .replace(',', '')
        : null,
    snippet: snippetOf(m.bodyText ?? m.subject ?? null),
  };
}

/** The email's opening words on one line (the pane cuts it with an ellipsis). */
function snippetOf(text: string | null): string | null {
  const line = text?.replace(/\s+/g, ' ').trim();
  return line ? line.slice(0, 160) : null;
}
