import { forwardedSenderNote } from '@marsa/core/forwarding';
import { USUAL_PICK_LABEL, type UsualPick } from '@marsa/core/quotes';
import { formatAmount, formatMoney } from '@marsa/core/format';
import { locodeName } from '@marsa/core/locodes';
import { clockTime, percentOf, shortDate } from '@marsa/core/metrics';
import { Badge, CheckLine, CheckList, DataTable, Fact, FactsStrip, Panel, Section } from '@marsa/ui';
import { Check, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Detail } from '../_lib/load';
import { PricePanel, type PriceOption } from './price-panel';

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
/** A UN/LOCODE's place name ("Jebel Ali"), or the code itself when unknown. */
const placeName = (code: string) => locodeName(code) ?? code;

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

/** The quote's facts; `compact`: the phone's four (pieces, chargeable, commodity, ready). */
export function QuoteFields({ detail, compact = false }: { detail: Detail; compact?: boolean }) {
  const q = detail.quote;
  if (!q) return null;
  const cargo = q.cargo as {
    pieces?: number;
    packageType?: string;
    grossWeightKg?: number;
    commodity?: string;
  };
  return (
    <FactsStrip variant="text" min={130}>
      {compact ? null : (
        <Fact
          label="Route"
          value={evidenceValue(detail, 'route') ?? `${airport(q.originCode)} → ${airport(q.destinationCode)}`}
        />
      )}
      <Fact
        label="Pieces"
        value={
          evidenceValue(detail, 'pieces') ??
          (cargo.pieces ? `${cargo.pieces} ${cargo.packageType ?? 'pieces'}` : '—')
        }
      />
      {compact ? null : (
        <Fact label="Gross weight" value={cargo.grossWeightKg ? `${cargo.grossWeightKg} kg` : '—'} />
      )}
      <Fact
        label="Chargeable"
        value={q.chargeableWeightKg !== null ? `${Number(q.chargeableWeightKg)} kg` : '—'}
      />
      <Fact label="Commodity" value={evidenceValue(detail, 'commodity') ?? cargo.commodity ?? '—'} />
      <Fact label="Ready" value={evidenceValue(detail, 'readyDate') ?? '—'} />
    </FactsStrip>
  );
}

/** The quote's options as the price panel shows them; every figure comes from the stored options. */
/** "Recommended · customer usually picks cheapest" (02 §2.5.2), when the customer has a clear habit. */
function recommendedNote(usual: UsualPick | undefined): string {
  const habit =
    usual === 'cheapest' || usual === 'fastest' ? usual : usual === 'direct' ? 'direct routing' : null;
  return habit ? `Recommended · customer usually picks ${habit}` : 'Recommended';
}

export function PriceBreakdown({
  detail,
  timeZone,
  variant = 'desktop',
}: {
  detail: Detail;
  timeZone: string;
  variant?: 'desktop' | 'mobile';
}) {
  const options = (detail.quote?.options ?? []) as Option[];
  if (options.length === 0 || !options[0]?.lines) return null;
  const currency = options[0].currency ?? 'AED';
  const sheet = detail.approval.evidence.rateSheet as { name?: string; validTo?: string } | undefined;
  const rule = detail.approval.evidence.marginRule as { name?: string } | undefined;
  const recommended = detail.payload?.recommendedOptionId;
  const amount = (v: number | undefined) => (v === undefined ? '—' : formatAmount(v, currency));
  const shaped: PriceOption[] = options.map((o, i) => {
    const id = o.id ?? String.fromCharCode(65 + i);
    const label = o.label ?? `Option ${id}`;
    const [name = label, ...rest] = label.split(' · ');
    const pct = o.marginMinor !== undefined && o.costMinor ? percentOf(o.marginMinor, o.costMinor) : null;
    return {
      id,
      label,
      // "A · Direct, 1 day": the phone's segments start each part with a capital.
      short: [name.replace(/^Option /, ''), ...rest]
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' · '),
      lines: (o.lines ?? []).map((l) => ({ label: l.label, basis: l.basis, amount: amount(l.costMinor) })),
      cost: amount(o.costMinor),
      margin: amount(o.marginMinor),
      // The rule's name already says its percentage ("margin rule 14%"); otherwise the margin on cost.
      marginBasis: rule?.name ?? (pct === null ? '' : `${pct}% of cost`),
      total: amount(o.totalMinor),
      summary: [
        `Cost ${amount(o.costMinor)}`,
        `margin ${amount(o.marginMinor)}${pct === null ? '' : ` (${pct}%)`}`,
        sheet?.name,
      ]
        .filter(Boolean)
        .join(' · '),
    };
  });
  const initial = shaped.find((o) => o.id === recommended)?.id ?? shaped[0]!.id;
  const others = options
    .map((o, i) => ({ o, id: shaped[i]!.id }))
    .filter(({ id }) => id !== initial && shaped.length > 1)
    .map(
      ({ o, id }) =>
        `Option ${id} is ${o.totalMinor === undefined ? '—' : formatMoney(o.totalMinor, currency)}`,
    );
  const source = [
    sheet?.name ? `From ${sheet.name}` : null,
    sheet?.validTo ? `valid to ${shortDate(new Date(`${sheet.validTo}T12:00:00Z`), timeZone)}` : null,
    ...others,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <PricePanel
      options={shaped}
      currency={currency}
      initial={initial}
      recommended={
        shaped.some((o) => o.id === recommended)
          ? { id: initial, note: recommendedNote(detail.customer?.usuallyPicks) }
          : undefined
      }
      source={source}
      variant={variant}
    />
  );
}

export function OriginalRequest({
  detail,
  timeZone,
  variant = 'desktop',
}: {
  detail: Detail;
  timeZone: string;
  variant?: 'desktop' | 'mobile';
}) {
  const r = detail.quote?.request;
  if (!r) return null;
  const quotes = Object.values((detail.quote?.extractedEvidence ?? {}) as Record<string, { quote?: string }>)
    .map((e) => e.quote)
    .filter((q): q is string => typeof q === 'string');
  const who = [
    r.fromName ?? r.fromAddress,
    r.receivedAt ? clockTime(r.receivedAt, timeZone) : null,
    r.channel,
    forwardedSenderNote(r),
  ]
    .filter(Boolean)
    .join(' · ');
  const text = (
    <p className="evidence-text" dir="auto">
      {highlight(r.bodyText ?? '', quotes)}
    </p>
  );
  if (variant === 'mobile') {
    return (
      <section className="sec evidence-m" aria-label="Original request">
        <span className="meta">Original request</span>
        {text}
      </section>
    );
  }
  return (
    <Section title="Original request" level="h3">
      <div className="panel evidence-box">
        <span className="meta">{who}</span>
        {text}
      </div>
      {quotes.length > 0 ? <span className="meta">Highlighted words are what the crew used.</span> : null}
    </Section>
  );
}

export function ChecksCard({
  checks,
  folded = false,
}: {
  checks: Array<{ id: string; result: string; message: string }>;
  /** The phone: one row ("4 checks passed") that opens the list. */
  folded?: boolean;
}) {
  if (checks.length === 0) return null;
  const open = checks.filter((c) => c.result !== 'pass').length;
  const list = (
    <CheckList label="Checks">
      {checks.map((c) => (
        <CheckLine key={c.id} status={c.result === 'pass' ? 'pass' : c.result === 'warn' ? 'warn' : 'fail'}>
          {c.message}
        </CheckLine>
      ))}
    </CheckList>
  );
  if (folded)
    return (
      <section aria-label="Checks">
        <details className="fold" open={open > 0 || undefined}>
          <summary>
            <span className={open === 0 ? 'fold-disc ok' : 'fold-disc warn'} aria-hidden="true">
              {open === 0 ? (
                <Check size={13} strokeWidth={2.4} />
              ) : (
                <TriangleAlert size={13} strokeWidth={2.2} />
              )}
            </span>
            <span className="fold-main">
              <span className="item-title">
                {open === 0
                  ? `${checks.length} checks passed`
                  : `${open} of ${checks.length} checks to look at`}
              </span>
            </span>
          </summary>
          <div className="fold-body">{list}</div>
        </details>
      </section>
    );
  return (
    <Section
      title="Checks"
      level="h3"
      action={
        open === 0 ? (
          <Badge tone="ok">{checks.length} passed</Badge>
        ) : (
          <Badge tone={checks.some((c) => c.result === 'fail') ? 'crit' : 'warn'}>{open} to look at</Badge>
        )
      }
    >
      <CheckList label="Checks">
        {checks.map((c) => (
          <CheckLine key={c.id} status={c.result === 'pass' ? 'pass' : c.result === 'warn' ? 'warn' : 'fail'}>
            {c.message}
          </CheckLine>
        ))}
      </CheckList>
    </Section>
  );
}

export function CustomerCard({ detail }: { detail: Detail }) {
  const c = detail.customer;
  if (!c) return null;
  return (
    <Section title={detail.quote?.customerName ?? 'This customer'} level="h3">
      <dl className="kv-grid">
        <dt>Quotes this year</dt>
        <dd className="num">{c.quotesThisYear}</dd>
        <dt>Won</dt>
        <dd className="num">{c.wonPercent === null ? c.won : `${c.won} (${c.wonPercent}%)`}</dd>
        <dt>Usually picks</dt>
        <dd>{USUAL_PICK_LABEL[c.usuallyPicks]}</dd>
      </dl>
    </Section>
  );
}

/** Facts for the kinds without a designed layout yet (their screens arrive with their crew members). */
export function KindFacts({ detail, timeZone }: { detail: Detail; timeZone: string }) {
  const { approval } = detail;
  if (approval.kind === 'resolve_mismatch') {
    const values = (approval.evidence.values ?? []) as Array<{ document: string; value: string }>;
    return (
      <Section title={`${String(approval.evidence.field ?? 'Values')} across the documents`} level="h3">
        <Panel>
          <DataTable
            caption="Values compared"
            rows={values}
            rowKey={(v) => v.document}
            columns={[
              { key: 'doc', header: 'Document', render: (v) => v.document },
              { key: 'value', header: 'Value', align: 'right', render: (v) => v.value },
            ]}
          />
        </Panel>
        <div className="cluster" style={{ gap: 12 }}>
          <a className="lnk" href={`/app/checks/${approval.id}`}>
            Compare all fields
          </a>
          {detail.shipment ? (
            <a className="lnk" href={`/app/shipments/${detail.shipment.ref}`}>
              Open shipment {detail.shipment.ref}
            </a>
          ) : null}
        </div>
      </Section>
    );
  }
  // B281: the rows exactly as they will be imported, each price as written in the sheet where read.
  if (approval.kind === 'import_rate_sheet') {
    const p = approval.payload as {
      sheets?: Array<{
        name: string;
        mode: string;
        validTo: string;
        validToDefaulted?: boolean;
        rates: Array<{
          originCode: string;
          destinationCode: string;
          viaCode: string | null;
          service: string;
          unit: string;
          breaks: Array<{ minQty: number; priceMinor: number }>;
          minChargeMinor: number | null;
          surcharges: Array<{ name: string; amountMinor: number; currency: string }>;
          currency: string;
          validTo: string;
          carrierName: string | null;
        }>;
      }>;
    };
    const e = (approval.evidence.emailedSheet ?? {}) as {
      readBy?: string;
      quotes?: Array<{ lane: string; quote: string }>;
      skipped?: Record<string, number>;
      truncated?: number;
    };
    const left =
      Object.values(e.skipped ?? {}).reduce((n, v) => n + v, 0) +
      (typeof e.truncated === 'number' ? e.truncated : 0);
    const UNIT: Record<string, string> = {
      per_kg: '/ kg',
      per_cbm: '/ cbm',
      per_wm: '/ W/M',
      per_20: "/ 20'",
      per_40: "/ 40'",
      per_40hc: '/ 40HC',
      per_shipment: '/ shipment',
    };
    return (
      <>
        {(p.sheets ?? []).map((sheet) => (
          <Section key={sheet.name} title={`${sheet.name} · ${sheet.rates.length} rates`} level="h3">
            <Panel>
              <DataTable
                caption={`Rates to import from ${sheet.name}`}
                rows={sheet.rates.map((r, i) => ({ ...r, i }))}
                rowKey={(r) => String(r.i)}
                columns={[
                  {
                    key: 'lane',
                    header: 'Lane',
                    // Names first ("Jebel Ali → Salalah"), the codes the rates are stored under beneath.
                    render: (r) => (
                      <span className="stack" style={{ gap: 2 }}>
                        <span>
                          {placeName(r.originCode)} → {placeName(r.destinationCode)}
                          {r.viaCode ? ` via ${placeName(r.viaCode)}` : ''}
                        </span>
                        <span className="meta mono">
                          {r.originCode} → {r.destinationCode}
                        </span>
                      </span>
                    ),
                  },
                  ...(sheet.rates.some((r) => !['direct', 'transshipment'].includes(r.service))
                    ? [
                        {
                          key: 'service',
                          header: sheet.mode === 'road' ? 'Truck' : 'Service',
                          render: (r: (typeof sheet.rates)[number]) =>
                            ['direct', 'transshipment'].includes(r.service) ? '—' : r.service,
                        },
                      ]
                    : []),
                  {
                    key: 'price',
                    header: 'Price',
                    align: 'right',
                    // Every band, as imported ("USD 4.20 / kg; 45+: USD 3.95").
                    render: (r) =>
                      `${r.breaks
                        .map(
                          (b) =>
                            `${b.minQty > 0 ? `${b.minQty}+: ` : ''}${formatMoney(b.priceMinor, r.currency)}`,
                        )
                        .join('; ')} ${UNIT[r.unit] ?? ''}`,
                  },
                  {
                    key: 'min',
                    header: 'Minimum',
                    align: 'right',
                    render: (r) =>
                      r.minChargeMinor !== null ? formatMoney(r.minChargeMinor, r.currency) : '—',
                  },
                  {
                    key: 'sur',
                    header: 'Surcharges',
                    hideNarrow: true,
                    render: (r) =>
                      r.surcharges.length
                        ? r.surcharges
                            .map((x) => `${x.name} ${formatMoney(x.amountMinor, x.currency)}`)
                            .join(', ')
                        : 'None',
                  },
                  {
                    key: 'to',
                    header: 'Valid to',
                    hideNarrow: true,
                    render: (r) => (sheet.validToDefaulted ? `${r.validTo} (default)` : r.validTo),
                  },
                ]}
              />
            </Panel>
          </Section>
        ))}
        {(p.sheets ?? []).some((x) => x.validToDefaulted) ? (
          <span className="meta">
            The sheet gives no end date: its rates run for the default period of your rate settings, to the
            date shown.
          </span>
        ) : null}
        <span className="meta">
          {e.readBy === 'mapping'
            ? 'Read by the saved column mapping.'
            : 'Read by the AI from the sheet; each price was checked against the text it quotes.'}
          {left > 0
            ? ` ${left} rows were left out (no known lane, low confidence, expired or over the limit).`
            : ''}
        </span>
      </>
    );
  }
  if (approval.kind === 'post_supplier_invoice') {
    return (
      <Section
        title={detail.invoices.length === 1 ? 'Invoice' : `${detail.invoices.length} invoices`}
        level="h3"
      >
        <Panel>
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
        </Panel>
      </Section>
    );
  }
  if (approval.kind === 'send_chase' && detail.requirement) {
    const r = detail.requirement;
    return (
      <FactsStrip variant="text" min={130}>
        <Fact label="Missing" value={r.label} />
        <Fact label="Shipment" value={<a href={`/app/shipments/${r.shipmentRef}`}>{r.shipmentRef}</a>} />
        <Fact label="Arrives" value={r.eta ? shortDate(r.eta, timeZone) : '—'} />
        <Fact label="Chased before" value={r.chaseCount === 0 ? 'Never' : `${r.chaseCount} times`} />
      </FactsStrip>
    );
  }
  if (approval.kind === 'send_followup' && detail.quote) {
    const q = detail.quote;
    const best = (q.options as Option[]).reduce<number | null>(
      (min, o) => (o.totalMinor !== undefined && (min === null || o.totalMinor < min) ? o.totalMinor : min),
      null,
    );
    return (
      <FactsStrip variant="text" min={130}>
        <Fact label="Quote" value={q.number} />
        <Fact label="Customer" value={q.customerName ?? '—'} />
        <Fact label="Sent" value={q.sentAt ? shortDate(q.sentAt, timeZone) : '—'} />
        <Fact label="Price" value={best === null ? '—' : formatMoney(best, q.currency)} />
      </FactsStrip>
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
      <Section
        title={`${rows.length === 1 ? '1 overdue invoice' : `${rows.length} overdue invoices`}${typeof e.step === 'string' ? ` · ${e.step} reminder` : ''}`}
        level="h3"
      >
        <Panel>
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
        </Panel>
        {e.overCreditLimit === true ? (
          <span className="meta">The account is over its credit limit.</span>
        ) : null}
      </Section>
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
      <FactsStrip variant="text" min={130}>
        <Fact label="Charge" value={typeof p.description === 'string' ? p.description : '—'} />
        <Fact label="To bill" value={amount(p.amountMinor)} />
        <Fact label="Costs on the shipment" value={amount(e.costTotalMinor)} />
        <Fact label="Billed so far" value={amount(e.billedTotalMinor)} />
        <Fact label="Markup" value={typeof e.markupPercent === 'number' ? `${e.markupPercent}%` : '—'} />
        <Fact label="Quote" value={typeof e.quoteNumber === 'string' ? e.quoteNumber : 'None'} />
      </FactsStrip>
    );
  }
  if (approval.kind === 'link_message' && detail.linkMessage) {
    return (
      <Section title={detail.linkMessage.subject ?? '(no subject)'} level="h3">
        <div className="panel evidence-box">
          <span className="meta">
            {[
              detail.linkMessage.fromName ?? detail.linkMessage.fromAddress,
              forwardedSenderNote(detail.linkMessage),
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
          <p className="evidence-text" dir="auto">
            {detail.linkMessage.bodyText ?? ''}
          </p>
        </div>
      </Section>
    );
  }
  return null;
}
