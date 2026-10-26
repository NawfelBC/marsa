import type { Mode } from '@marsa/core/enums';
import { formatMoney } from '@marsa/core/format';
import { CLASSIFICATION_LABEL, NOT_FOR_THE_CREW } from '@marsa/core/inbound';
import { modeLabel } from '@marsa/core/shipments';

// What the Outlook task pane shows (02 §2.15, OutlookPanel mockup), built on the server so the pane
// only lays it out. Pure, tested without a database.

export interface PanelQuote {
  quoteId: string;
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
  message: { id: string; label: string; subject: string | null; nothingForCrew: boolean };
  shipment: { ref: string; title: string; stage: string } | null;
  quote: PanelQuote | null;
  documents: Array<{ filename: string; types: string[] }>;
  /** The shipment's open checks (emails that are not quotes: 02 §2.15 compact view). */
  checks: Array<{ result: 'pass' | 'warn' | 'fail'; message: string }>;
  managers: Array<{ id: string; name: string }>;
}

export interface QuoteInput {
  id: string;
  mode: Mode | null;
  originCode: string | null;
  destinationCode: string | null;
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
    crewLine:
      drafted === null
        ? 'Pricing Officer'
        : `Pricing Officer · drafted in ${drafted < 60 ? `${drafted} s` : `${Math.round(drafted / 60)} min`}`,
    title: [
      q.mode ? modeLabel(q.mode, [], cargo.packageType ?? null, 'short') : null,
      q.originCode && q.destinationCode ? `${q.originCode.slice(2)} → ${q.destinationCode.slice(2)}` : null,
    ]
      .filter(Boolean)
      .join(' · '),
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
        label: String(o.label ?? o.id).replace(/^Option\s+/, ''),
        margin: `margin ${formatMoney(marginMinor, currency, { decimals: 'auto' })} · ${Math.round(markup)}%`,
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

export function messageHeader(m: { id: string; classification: string | null; subject: string | null }) {
  const classification = m.classification ?? 'other';
  return {
    id: m.id,
    label: CLASSIFICATION_LABEL[classification] ?? 'Email',
    subject: m.subject,
    nothingForCrew: NOT_FOR_THE_CREW.includes(classification),
  };
}
