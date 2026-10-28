import { forwardedSenderNote } from '@marsa/core/forwarding';
import { USUAL_PICK_LABEL } from '@marsa/core/quotes';
import { formatAmount, formatMoney } from '@marsa/core/format';
import { clockTime, shortDate } from '@marsa/core/metrics';
import { Card, CheckLine, DataTable, Field, FieldGrid, Stack } from '@marsa/ui/legacy';
import type { ReactNode } from 'react';
import type { Detail } from '../_lib/load';

// The evidence beside a decision (02 §2.5.2): every number on screen comes from a record (the quote's
// options, the invoice, the checks), and extracted values point back to the words they came from.

type Option = {
  id?: string;
  label?: string;
  costMinor?: number;
  totalMinor?: number;
  marginMinor?: number;
  currency?: string;
  lines?: Array<{ label: string; basis: string; costMinor: number; sellMinor: number }>;
};

const airport = (code: string | null) => (code && code.length === 5 ? code.slice(2) : (code ?? '—'));

/** Splits text around the quoted source spans, which are wrapped in <mark>. */
export function highlight(text: string, quotes: string[]): ReactNode[] {
  const spans = quotes
    .map((q) => {
      const at = text.toLowerCase().indexOf(q.toLowerCase());
      return at >= 0 ? { at, end: at + q.length } : null;
    })
    .filter((s): s is { at: number; end: number } => s !== null)
    .sort((a, b) => a.at - b.at);
  const out: ReactNode[] = [];
  let cursor = 0;
  for (const s of spans) {
    if (s.at < cursor) continue;
    if (s.at > cursor) out.push(text.slice(cursor, s.at));
    out.push(<mark key={s.at}>{text.slice(s.at, s.end)}</mark>);
    cursor = s.end;
  }
  out.push(text.slice(cursor));
  return out;
}

function evidenceValue(detail: Detail, key: string): string | null {
  const e = detail.quote?.extractedEvidence?.[key] as { value?: unknown } | undefined;
  return typeof e?.value === 'string' ? e.value : null;
}

export function QuoteFields({ detail }: { detail: Detail }) {
  const q = detail.quote;
  if (!q) return null;
  const cargo = q.cargo as {
    pieces?: number;
    packageType?: string;
    grossWeightKg?: number;
    commodity?: string;
  };
  return (
    <FieldGrid>
      <Field
        label="Route"
        value={evidenceValue(detail, 'route') ?? `${airport(q.originCode)} → ${airport(q.destinationCode)}`}
      />
      <Field
        label="Pieces"
        value={
          evidenceValue(detail, 'pieces') ??
          (cargo.pieces ? `${cargo.pieces} ${cargo.packageType ?? 'pieces'}` : '—')
        }
      />
      <Field label="Gross weight" value={cargo.grossWeightKg ? `${cargo.grossWeightKg} kg` : '—'} />
      <Field
        label="Chargeable"
        value={q.chargeableWeightKg !== null ? `${Number(q.chargeableWeightKg)} kg` : '—'}
        tone="accent"
      />
      <Field label="Commodity" value={evidenceValue(detail, 'commodity') ?? cargo.commodity ?? '—'} />
      <Field label="Ready" value={evidenceValue(detail, 'readyDate') ?? '—'} />
    </FieldGrid>
  );
}

/** Every cost line across the options, in order of first appearance: options may differ in lines. */
function lineLabels(options: Option[]): Array<{ label: string; basis: string }> {
  const seen = new Map<string, string>();
  for (const o of options) for (const l of o.lines ?? []) if (!seen.has(l.label)) seen.set(l.label, l.basis);
  return [...seen].map(([label, basis]) => ({ label, basis }));
}

export function PriceBreakdown({ detail, timeZone }: { detail: Detail; timeZone: string }) {
  const options = (detail.quote?.options ?? []) as Option[];
  if (options.length === 0 || !options[0]?.lines) return null;
  const currency = options[0].currency ?? 'AED';
  const sheet = detail.approval.evidence.rateSheet as { name?: string; validTo?: string } | undefined;
  const rule = detail.approval.evidence.marginRule as { name?: string } | undefined;
  const source = [
    sheet?.name,
    sheet?.validTo ? `valid to ${shortDate(new Date(`${sheet.validTo}T12:00:00Z`), timeZone)}` : null,
    rule?.name,
  ]
    .filter(Boolean)
    .join(' · ');
  type Row = {
    key: string;
    label: string;
    basis: string;
    values: Array<number | null>;
    kind: 'line' | 'cost' | 'price';
  };
  const rows: Row[] = [
    ...lineLabels(options).map((line, i): Row => ({
      key: `l${i}`,
      label: line.label,
      basis: line.basis,
      values: options.map((o) => o.lines?.find((l) => l.label === line.label)?.costMinor ?? null),
      kind: 'line',
    })),
    { key: 'cost', label: 'Cost', basis: '', values: options.map((o) => o.costMinor ?? null), kind: 'cost' },
    {
      key: 'price',
      label: `Price to customer (${currency})`,
      basis: `margin ${options.map((o) => (o.marginMinor !== undefined ? formatAmount(o.marginMinor, currency) : '—')).join(' / ')}`,
      values: options.map((o) => o.totalMinor ?? null),
      kind: 'price',
    },
  ];
  const recommended = detail.payload?.recommendedOptionId;
  return (
    <Card as="section" aria-label="Price breakdown">
      <Stack gap={10}>
        <div className="m-head">
          <h3 className="m-h3">Price breakdown</h3>
          {source ? <span className="m-desc">{source}</span> : null}
        </div>
        <DataTable
          className="ap-breakdown"
          caption="Price breakdown"
          rows={rows}
          rowKey={(r) => r.key}
          columns={[
            {
              key: 'line',
              header: 'Line',
              // The basis sits under the line, not in a column of its own: with two options the
              // five columns were wider than the card, hiding the recommended option (B140).
              render: (r) => (
                <span className="ap-line">
                  <span style={r.kind === 'cost' ? { color: 'var(--muted)', fontWeight: 500 } : undefined}>
                    {r.label}
                  </span>
                  {r.basis ? <span className="ap-basis">{r.basis}</span> : null}
                </span>
              ),
            },
            ...options.map((o, i) => {
              const [name, ...rest] = (o.label ?? `Option ${i + 1}`).split(' · ');
              return {
                key: `o${i}`,
                header: (
                  <span className="ap-opt">
                    <span>{name}</span>
                    {rest.length > 0 ? (
                      <>
                        <span className="m-sr"> · </span>
                        <span className="ap-opt-detail">{rest.join(' · ')}</span>
                      </>
                    ) : null}
                    {recommended && o.id === recommended ? (
                      <span className="m-sr"> (recommended)</span>
                    ) : null}
                  </span>
                ),
                align: 'right' as const,
                highlight: Boolean(recommended && o.id === recommended),
                render: (r: Row) => {
                  const v = r.values[i];
                  const text = v === null || v === undefined ? '—' : formatAmount(v, currency);
                  return r.kind === 'price' ? (
                    <span style={{ color: 'var(--accent-text)', fontWeight: 800 }}>{text}</span>
                  ) : (
                    text
                  );
                },
              };
            }),
          ]}
        />
      </Stack>
    </Card>
  );
}

/** Phone: the breakdown as compact rows, "A / B" per line (02 §2.5.2 mobile). */
export function CompactBreakdown({ detail, timeZone }: { detail: Detail; timeZone: string }) {
  const options = (detail.quote?.options ?? []) as Option[];
  if (options.length === 0 || !options[0]?.lines) return null;
  const currency = options[0].currency ?? 'AED';
  const ids = options.map((o, i) => o.id ?? String.fromCharCode(65 + i)).join(' / ');
  const joined = (values: Array<number | undefined>) =>
    values.map((v) => (v === undefined ? '—' : formatAmount(v, currency))).join(' / ');
  const sheet = detail.approval.evidence.rateSheet as { name?: string; validTo?: string } | undefined;
  const row = (label: ReactNode, value: string, strong = false) => (
    <div
      key={String(label)}
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        gap: 12,
        padding: '10px 0',
        borderTop: '1px solid var(--line)',
        fontSize: 13.5,
      }}
    >
      <span style={{ color: strong ? 'var(--text)' : 'var(--text-2)', fontWeight: strong ? 700 : 400 }}>
        {label}
      </span>
      <span
        className="m-num"
        style={{ fontWeight: 700, color: strong ? 'var(--accent-text)' : 'var(--text)' }}
      >
        {value}
      </span>
    </div>
  );
  return (
    <section aria-label="Price breakdown">
      <div className="m-head" style={{ marginBottom: 8 }}>
        <h2 className="m-h3">Price breakdown</h2>
        <span className="m-desc">
          {ids}, in {currency}
        </span>
      </div>
      <Card>
        {lineLabels(options).map((line) =>
          row(
            `${line.label} · ${line.basis}`,
            joined(options.map((o) => o.lines?.find((l) => l.label === line.label)?.costMinor)),
          ),
        )}
        {row('Cost', joined(options.map((o) => o.costMinor)))}
        {row('Price to customer', joined(options.map((o) => o.totalMinor)), true)}
      </Card>
      {sheet?.name ? (
        <p className="m-desc" style={{ margin: '8px 2px 0' }}>
          {sheet.name}
          {sheet.validTo ? ` · valid to ${shortDate(new Date(`${sheet.validTo}T12:00:00Z`), timeZone)}` : ''}
        </p>
      ) : null}
    </section>
  );
}

/** Phone: the options as cards, recommended first (02 §2.5.2). */
export function OptionCards({ detail, usuallyPicks }: { detail: Detail; usuallyPicks: string | null }) {
  const options = (detail.quote?.options ?? []) as Option[];
  const recommended = detail.payload?.recommendedOptionId;
  const ordered = [...options].sort((a, b) => Number(b.id === recommended) - Number(a.id === recommended));
  return (
    <Stack gap={10}>
      {ordered.map((o) => {
        const isRec = o.id === recommended;
        const currency = o.currency ?? 'AED';
        return (
          <Card key={o.id ?? o.label} glow={isRec}>
            <div
              className="m-row"
              style={{
                justifyContent: 'space-between',
                alignItems: 'flex-start',
                padding: 0,
                background: 'none',
              }}
            >
              <div className="m-row-main">
                {isRec ? (
                  <span className="m-meta" style={{ color: 'var(--accent-text)' }}>
                    Recommended{usuallyPicks ? ` · customer usually picks ${usuallyPicks.toLowerCase()}` : ''}
                  </span>
                ) : null}
                <span className="m-title">{(o.label ?? '').replace(/^Option /, '')}</span>
                <span className="m-desc">
                  cost {o.costMinor !== undefined ? formatAmount(o.costMinor, currency) : '—'} · margin{' '}
                  {o.marginMinor !== undefined ? formatMoney(o.marginMinor, currency) : '—'}
                </span>
              </div>
              <span
                className="m-num"
                style={{ fontWeight: 800, color: isRec ? 'var(--accent-text)' : undefined }}
              >
                {o.totalMinor !== undefined ? formatMoney(o.totalMinor, currency) : '—'}
              </span>
            </div>
          </Card>
        );
      })}
    </Stack>
  );
}

export function OriginalRequest({ detail, timeZone }: { detail: Detail; timeZone: string }) {
  const r = detail.quote?.request;
  if (!r) return null;
  const quotes = Object.values((detail.quote?.extractedEvidence ?? {}) as Record<string, { quote?: string }>)
    .map((e) => e.quote)
    .filter((q): q is string => typeof q === 'string');
  return (
    <Card as="section" aria-label="Original request">
      <Stack gap={10}>
        <h3 className="m-h3">Original request</h3>
        <span className="m-meta">
          {[
            r.fromName ?? r.fromAddress,
            r.receivedAt ? clockTime(r.receivedAt, timeZone) : null,
            r.channel,
            forwardedSenderNote(r),
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
        <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.75, whiteSpace: 'pre-line' }} dir="auto">
          {highlight(r.bodyText ?? '', quotes)}
        </p>
      </Stack>
    </Card>
  );
}

export function ChecksCard({ checks }: { checks: Array<{ id: string; result: string; message: string }> }) {
  if (checks.length === 0) return null;
  const failed = checks.some((c) => c.result !== 'pass');
  return (
    <Card as="section" aria-label="Checks">
      <Stack gap={12}>
        <h3 className="m-h3">{failed ? 'Checks' : 'Checks passed'}</h3>
        {checks.map((c) => (
          <CheckLine key={c.id} status={c.result === 'pass' ? 'pass' : c.result === 'warn' ? 'warn' : 'fail'}>
            {c.message}
          </CheckLine>
        ))}
      </Stack>
    </Card>
  );
}

export function CustomerCard({ detail }: { detail: Detail }) {
  const c = detail.customer;
  if (!c) return null;
  const row = (label: string, value: string) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13.5, color: 'var(--text-2)' }}>
      <span>{label}</span>
      <span className="m-num" style={{ color: 'var(--text)', fontWeight: 700 }}>
        {value}
      </span>
    </div>
  );
  return (
    <Card as="section" aria-label="This customer">
      <Stack gap={8}>
        <h3 className="m-h3">This customer</h3>
        {row('Quotes this year', String(c.quotesThisYear))}
        {row('Won', c.wonPercent === null ? String(c.won) : `${c.won} (${c.wonPercent}%)`)}
        {row('Usually picks', USUAL_PICK_LABEL[c.usuallyPicks])}
      </Stack>
    </Card>
  );
}

/** Facts for the kinds without a designed layout yet (their screens arrive with their crew members). */
export function KindFacts({ detail, timeZone }: { detail: Detail; timeZone: string }) {
  const { approval } = detail;
  if (approval.kind === 'resolve_mismatch') {
    const values = (approval.evidence.values ?? []) as Array<{ document: string; value: string }>;
    return (
      <Card as="section" aria-label="What does not match">
        <Stack gap={10}>
          <h3 className="m-h3">{String(approval.evidence.field ?? 'Values')} across the documents</h3>
          <DataTable
            caption="Values compared"
            rows={values}
            rowKey={(v) => v.document}
            columns={[
              { key: 'doc', header: 'Document', render: (v) => v.document },
              { key: 'value', header: 'Value', align: 'right', render: (v) => v.value },
            ]}
          />
          <div className="m-cluster" style={{ gap: 12 }}>
            <a href={`/app/checks/${approval.id}`}>Compare all fields</a>
            {detail.shipment ? (
              <a href={`/app/shipments/${detail.shipment.ref}`}>Open shipment {detail.shipment.ref}</a>
            ) : null}
          </div>
        </Stack>
      </Card>
    );
  }
  if (approval.kind === 'post_supplier_invoice') {
    return (
      <Card as="section" aria-label="Invoices">
        <Stack gap={10}>
          <h3 className="m-h3">
            {detail.invoices.length === 1 ? 'Invoice' : `${detail.invoices.length} invoices`}
          </h3>
          <DataTable
            caption="Invoices to post"
            rows={detail.invoices}
            rowKey={(i) => i.id}
            columns={[
              { key: 'n', header: 'Invoice', render: (i) => i.invoiceNumber ?? '—' },
              { key: 's', header: 'Supplier', render: (i) => i.supplierName ?? '—' },
              { key: 'trn', header: 'TRN', render: (i) => i.supplierTrn ?? 'Missing' },
              {
                key: 'vat',
                header: 'VAT',
                align: 'right',
                render: (i) => (i.vatMinor === null ? '—' : formatAmount(i.vatMinor, i.currency)),
              },
              {
                key: 't',
                header: 'Total',
                align: 'right',
                render: (i) => (i.totalMinor === null ? '—' : formatMoney(i.totalMinor, i.currency)),
              },
            ]}
          />
        </Stack>
      </Card>
    );
  }
  if (approval.kind === 'send_chase' && detail.requirement) {
    const r = detail.requirement;
    return (
      <FieldGrid>
        <Field label="Missing" value={r.label} />
        <Field label="Shipment" value={<a href={`/app/shipments/${r.shipmentRef}`}>{r.shipmentRef}</a>} />
        <Field label="Arrives" value={r.eta ? shortDate(r.eta, timeZone) : '—'} />
        <Field label="Chased before" value={r.chaseCount === 0 ? 'Never' : `${r.chaseCount} times`} />
      </FieldGrid>
    );
  }
  if (approval.kind === 'send_followup' && detail.quote) {
    const q = detail.quote;
    const best = (q.options as Option[]).reduce<number | null>(
      (min, o) => (o.totalMinor !== undefined && (min === null || o.totalMinor < min) ? o.totalMinor : min),
      null,
    );
    return (
      <FieldGrid>
        <Field label="Quote" value={q.number} />
        <Field label="Customer" value={q.customerName ?? '—'} />
        <Field label="Sent" value={q.sentAt ? shortDate(q.sentAt, timeZone) : '—'} />
        <Field label="Price" value={best === null ? '—' : formatMoney(best, q.currency)} />
      </FieldGrid>
    );
  }
  if (approval.kind === 'send_payment_reminder') {
    // The invoices and amounts are code's (02 §3.11): the draft lists them; this is what it must say.
    const e = approval.evidence as { invoices?: unknown; overCreditLimit?: unknown; step?: unknown };
    const rows = (Array.isArray(e.invoices) ? e.invoices : []) as Array<{
      number: string;
      dueDate: string;
      daysOverdue: number;
      balanceMinor: number;
      currency: string;
    }>;
    return (
      <Card as="section" aria-label="Overdue invoices">
        <Stack gap={10}>
          <h3 className="m-h3">
            {rows.length === 1 ? '1 overdue invoice' : `${rows.length} overdue invoices`}
            {typeof e.step === 'string' ? ` · ${e.step} reminder` : ''}
          </h3>
          <DataTable
            caption="Overdue invoices in this reminder"
            rows={rows}
            rowKey={(r) => r.number}
            columns={[
              { key: 'n', header: 'Invoice', render: (r) => r.number },
              { key: 'd', header: 'Due', render: (r) => r.dueDate },
              { key: 'o', header: 'Days overdue', align: 'right', render: (r) => String(r.daysOverdue) },
              {
                key: 'b',
                header: 'Balance',
                align: 'right',
                render: (r) => formatMoney(r.balanceMinor, r.currency, { decimals: 'always' }),
              },
            ]}
          />
          {e.overCreditLimit === true ? (
            <span className="m-meta">The account is over its credit limit.</span>
          ) : null}
        </Stack>
      </Card>
    );
  }
  if (approval.kind === 'bill_unbilled_cost') {
    // Code computed every number here (02 §3.10): the cost, what was billed and the markup.
    const p = approval.payload as { description?: unknown; amountMinor?: unknown; currency?: unknown };
    const e = approval.evidence as {
      costTotalMinor?: unknown;
      billedTotalMinor?: unknown;
      markupPercent?: unknown;
      quoteNumber?: unknown;
    };
    const currency = typeof p.currency === 'string' ? p.currency : 'AED';
    const amount = (v: unknown) => (typeof v === 'number' ? formatMoney(v, currency) : '—');
    return (
      <FieldGrid>
        <Field label="Charge" value={typeof p.description === 'string' ? p.description : '—'} />
        <Field label="To bill" value={amount(p.amountMinor)} />
        <Field label="Costs on the shipment" value={amount(e.costTotalMinor)} />
        <Field label="Billed so far" value={amount(e.billedTotalMinor)} />
        <Field label="Markup" value={typeof e.markupPercent === 'number' ? `${e.markupPercent}%` : '—'} />
        <Field label="Quote" value={typeof e.quoteNumber === 'string' ? e.quoteNumber : 'None'} />
      </FieldGrid>
    );
  }
  if (approval.kind === 'link_message' && detail.linkMessage) {
    return (
      <Card as="section" aria-label="The email">
        <Stack gap={8}>
          <h3 className="m-h3">{detail.linkMessage.subject ?? '(no subject)'}</h3>
          <span className="m-meta">
            {[
              detail.linkMessage.fromName ?? detail.linkMessage.fromAddress,
              forwardedSenderNote(detail.linkMessage),
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
          <p style={{ margin: 0, whiteSpace: 'pre-line' }} dir="auto">
            {detail.linkMessage.bodyText ?? ''}
          </p>
        </Stack>
      </Card>
    );
  }
  return null;
}
