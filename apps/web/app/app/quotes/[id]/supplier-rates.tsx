import type { Offer, OfferFlag } from '@marsa/core/freight';
import { FREIGHT_TERMS, SUPPLIER_TYPE_LABEL, supplierTypeOf } from '@marsa/core/freight';
import { formatMoney } from '@marsa/core/format';
import { shortDate } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import { offerOfResponse } from '@marsa/crew';
import { Badge, DesktopOnly, MobileOnly, Section, StatusDot, Term, type Tone } from '@marsa/ui';
import type { LegPlan } from '@marsa/core/freight';
import { LegPlanPanel, type LegRow } from '../../_components/leg-plan';

type LegPlanEdit = NonNullable<Parameters<typeof LegPlanPanel>[0]['edit']>;
import { LegContacts, type LegContactRecipient } from './leg-contacts';
import { AddReplyForm, GetFreshRatesButton, UseOfferButton } from './supplier-forms';

// The quote's supplier rates (M15, 02 §3.7): who was asked and why, each offer all-in in the company
// currency with its flags, every amount with the supplier's own words, the recommendation and its reason,
// "Better rate arrived" when a late offer beats the one quoted. Numbers come from code (B252).

export interface SupplierRatesProps {
  quote: { id: string; number: string; status: string; betterRateResponseId: string | null };
  request: {
    id: string;
    ref: string;
    status: string;
    deadlineAt: Date | null;
    chosenResponseId: string | null;
    recommendation: {
      responseId: string | null;
      reason: string | null;
      legs?: Record<string, { responseId: string | null; reason: string | null; allInMinor: number | null }>;
      totalMinor?: number | null;
      missing?: string[];
    } | null;
  };
  /** The leg plan (B260), in words, and what "Change the plan" needs while the batch waits. */
  plan: LegPlan & { chosen?: Record<string, string> };
  planText: string;
  legRows: LegRow[];
  legEdit: LegPlanEdit | null;
  recipients: Array<
    LegContactRecipient & {
      reason: string | null;
      tags?: string[];
    }
  >;
  /** Each supplier's active contacts, for "Change contact" while the batch waits (B271); else null. */
  contactOptions: Record<string, Array<{ id: string; name: string; email: string }>> | null;
  responses: Array<{
    id: string;
    partnerId: string;
    partnerName: string;
    offer: unknown;
    priceLines: Array<Record<string, unknown>> | null;
    totalMinor: number | null;
    currency: string | null;
    validUntil: string | null;
    transitDays: number | null;
    allInMinor: number | null;
    flags: Array<Record<string, unknown>>;
    source: string;
    late: boolean;
    leg: string;
    isBest?: boolean;
    createdAt: Date;
  }>;
  supplierTags: Record<string, { tags: string[]; kind: string }>;
  currency: string;
  fx: { rates: Record<string, number>; updatedAt: string | null };
  timeZone: string;
  canAct: boolean;
  actingAs: string | null;
  canAskFresh: boolean;
}

const FLAG_TONE: Record<string, Tone> = { crit: 'crit', warn: 'warn', info: 'muted' };

const stated = <T,>(v: { value: T | null } | undefined, show: (x: T) => string) =>
  v && v.value !== null ? show(v.value) : 'Not stated';

const BASIS: Record<string, string> = {
  per_container: 'per container',
  per_kg: 'per kg',
  per_cbm: 'per cbm',
  per_wm: 'per W/M',
  per_bl: 'per B/L',
  per_shipment: 'per shipment',
  unknown: 'basis not stated',
};

export function SupplierRates(p: SupplierRatesProps) {
  const notSent = p.request.status === 'drafted';
  const latest = new Map<string, SupplierRatesProps['responses'][number]>();
  for (const r of p.responses) latest.set(r.partnerId, r);
  // A request compared before B252 (the seed's) has the supplier's total and the "best" mark only.
  const recommendedId = p.request.recommendation?.responseId ?? p.responses.find((r) => r.isBest)?.id ?? null;
  const usedId = p.request.chosenResponseId ?? recommendedId;
  // Per leg (B260): a person's pick, else the leg's recommendation.
  const usedFor = (leg: string) =>
    leg === 'main' || leg === 'bundle'
      ? usedId
      : (p.plan.chosen?.[leg] ?? p.request.recommendation?.legs?.[leg]?.responseId ?? null);
  const legName = Object.fromEntries(p.legRows.map((r) => [r.key, r.label]));
  const money = (v: number | null) => (v === null ? '—' : formatMoney(v, p.currency));
  const allIn = (r: { allInMinor: number | null; totalMinor: number | null; currency: string | null }) =>
    r.allInMinor !== null
      ? money(r.allInMinor)
      : r.totalMinor !== null && r.currency
        ? formatMoney(r.totalMinor, r.currency)
        : '—';
  const day = (iso: string) => shortDate(new Date(`${iso}T12:00:00Z`), p.timeZone);
  const open = ['needs_rates', 'draft', 'pending_approval'].includes(p.quote.status);
  // A supplier waiting for a person to pick a contact is not asked (B271): not counted, no offer row.
  const asked = p.recipients.filter((r) => r.status !== 'needs_pick');
  const replied = asked.filter((r) => r.status === 'replied').length;
  const rows = asked.map((r) => {
    const reply = latest.get(r.partnerId);
    const offer = reply ? offerOfResponse(reply) : null;
    const flags = (reply?.flags ?? []) as unknown as OfferFlag[];
    const info = p.supplierTags[r.partnerId];
    const type = SUPPLIER_TYPE_LABEL[supplierTypeOf(info?.tags ?? [], info?.kind)];
    const status: { tone: Tone; label: string } = notSent
      ? { tone: 'muted', label: 'Not sent yet' }
      : reply && reply.id === usedFor(r.leg)
        ? { tone: 'ok', label: p.request.chosenResponseId ? 'Picked' : 'Recommended' }
        : reply
          ? flags.some((f) => f.code === 'missing_local_charges' || f.code === 'missing_freight')
            ? { tone: 'muted', label: 'Partial reply' }
            : { tone: 'muted', label: reply.late ? 'Replied late' : 'Replied' }
          : r.status === 'declined'
            ? { tone: 'muted', label: 'Declined' }
            : r.status === 'no_reply' || r.flaggedAt
              ? { tone: 'warn', label: 'No reply' }
              : r.chasedAt
                ? { tone: 'info', label: 'Followed up' }
                : { tone: 'info', label: 'Waiting' };
    return { r, reply, offer, flags, type, status, used: reply !== undefined && reply.id === usedFor(r.leg) };
  });
  const sorted = [...rows].sort(
    (a, b) =>
      (a.reply?.allInMinor ?? Number.MAX_SAFE_INTEGER) - (b.reply?.allInMinor ?? Number.MAX_SAFE_INTEGER) ||
      a.r.name.localeCompare(b.r.name),
  );
  const used = rows.find((x) => x.reply?.id === usedId) ?? null;
  const better = p.quote.betterRateResponseId
    ? rows.find((x) => x.reply?.id === p.quote.betterRateResponseId)
    : null;
  const fxLine = Object.entries(p.fx.rates)
    .map(([c, v]) => `${c} ${v}`)
    .join(' · ');
  const pending = asked.filter((r) => !latest.has(r.partnerId) && r.status === 'pending');

  return (
    <Section
      title="Supplier rates"
      action={
        <span className="meta">
          <span className="mono">{p.request.ref}</span> ·{' '}
          {notSent
            ? 'not sent yet'
            : `${replied} of ${asked.length} in${p.request.deadlineAt && p.request.status !== 'closed' ? ` · reply by ${shortDate(p.request.deadlineAt, p.timeZone)}` : ''}`}
        </span>
      }
    >
      <LegPlanPanel planText={p.planText} rows={p.legRows} edit={notSent ? p.legEdit : null} />
      {/* Requests from before per-leg contacts (B271) have no routing: their offers table says it all. */}
      {p.recipients.some((r) => r.routing) ? (
        <LegContacts
          quoteId={p.quote.id}
          plan={p.plan}
          legName={legName}
          recipients={p.recipients}
          rateOf={(partnerId) => {
            const reply = latest.get(partnerId);
            return {
              replied: reply !== undefined,
              rate: reply && (reply.allInMinor !== null || reply.totalMinor !== null) ? allIn(reply) : null,
            };
          }}
          notSent={notSent}
          contactOptions={notSent && p.canAct ? p.contactOptions : null}
          ownTariff={p.plan.legs
            .filter((l) => l.source === 'own_tariff' && l.own)
            .map((l) => ({
              leg: l.key,
              label: l.own!.label,
              rate: `${formatMoney(l.own!.amountMinor, l.own!.currency)} ${BASIS[l.own!.basis] ?? ''}`.trim(),
            }))}
          actingAs={p.actingAs}
        />
      ) : null}
      {notSent ? (
        <p className="meta" style={{ margin: 0 }}>
          The Procurement Officer drafted this request to {asked.length} supplier
          {asked.length === 1 ? '' : 's'}. Nothing goes out until someone approves it in{' '}
          <a href="/app/approvals" className="lnk">
            Approvals
          </a>
          .
        </p>
      ) : null}

      {better?.reply && used?.reply && better.reply.allInMinor !== null && used.reply.allInMinor !== null ? (
        <div className="panel pad stack" style={{ gap: 6 }} role="status">
          <StatusDot tone="accent">
            <strong>Better rate arrived</strong>
          </StatusDot>
          <span>
            {displayOrganizationName(better.r.name)} replied late at {money(better.reply.allInMinor)}{' '}
            <Term tip={FREIGHT_TERMS.allIn}>all-in</Term>,{' '}
            {money(used.reply.allInMinor - better.reply.allInMinor)} below the offer this quote used.
            {p.quote.status === 'sent'
              ? ' The customer has not accepted yet: you can send a revised quote.'
              : ''}
          </span>
        </div>
      ) : null}

      {used?.reply && !notSent ? (
        <div className="panel pad stack" style={{ gap: 6 }}>
          <span>
            <strong>
              {p.request.chosenResponseId ? 'Picked' : 'Recommended'}: {displayOrganizationName(used.r.name)}{' '}
              · <span className="num">{money(used.reply.allInMinor)}</span>{' '}
              <Term tip={FREIGHT_TERMS.allIn}>all-in</Term>
            </strong>
          </span>
          {p.request.recommendation?.reason && !p.request.chosenResponseId ? (
            <span className="meta">{p.request.recommendation.reason}</span>
          ) : null}
          <span className="meta">
            The all-in is the whole shipment in {p.currency}, at the company’s exchange rates ({fxLine}
            {p.fx.updatedAt ? `, set ${day(p.fx.updatedAt)}` : ''}).
          </span>
        </div>
      ) : null}

      {p.plan.legs.length > 1 && !notSent ? (
        <div className="panel pad cluster" style={{ gap: 8, justifyContent: 'space-between' }}>
          <span>
            <strong>Job total</strong>{' '}
            <span className="meta">best price per leg, {p.plan.legs.length} legs</span>
          </span>
          {p.request.recommendation?.totalMinor != null ? (
            <strong className="num">{money(p.request.recommendation.totalMinor)}</strong>
          ) : (
            // The legs as a wrapping line beside the dot: a long list never runs off a phone screen.
            <span className="cluster" style={{ gap: 6 }}>
              <StatusDot tone="warn">No price yet</StatusDot>
              <span className="meta">
                Still missing:{' '}
                {(p.request.recommendation?.missing ?? p.plan.legs.map((l) => l.key))
                  .map((k) => (legName[k] ?? k).toLowerCase())
                  .join(', ')}
              </span>
            </span>
          )}
        </div>
      ) : null}

      {p.plan.legs
        .filter((l) => l.source === 'suppliers')
        .map((leg) => {
          const group = sorted.filter((x) => (x.r.leg ?? 'main') === leg.key);
          const title = legName[leg.key] ?? 'Offers';
          const best = p.request.recommendation?.legs?.[leg.key]?.allInMinor ?? null;
          return (
            <div key={leg.key} className="stack" style={{ gap: 8 }}>
              {p.plan.legs.length > 1 ? (
                <div className="cluster" style={{ gap: 8, justifyContent: 'space-between' }}>
                  <h3 className="h2">{title}</h3>
                  {notSent ? null : best !== null ? (
                    <span className="meta num">Best {money(best)}</span>
                  ) : (
                    <StatusDot tone="warn">No price yet</StatusDot>
                  )}
                </div>
              ) : null}
              <DesktopOnly>
                <div className="panel tbl-wrap" tabIndex={0}>
                  <table className="tbl compact" aria-label={`Offers: ${title}`}>
                    <thead>
                      <tr>
                        <th scope="col">Supplier</th>
                        <th scope="col" className="r">
                          <Term tip={FREIGHT_TERMS.allIn}>All-in</Term> {p.currency}
                        </th>
                        <th scope="col">
                          <Term tip={FREIGHT_TERMS.validity}>Valid to</Term>
                        </th>
                        <th scope="col">Transit</th>
                        <th scope="col">
                          <Term tip={FREIGHT_TERMS.freeDays}>Free days</Term>
                        </th>
                        <th scope="col">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.map(({ r, reply, offer, flags, type, status, used }) => (
                        <tr key={r.partnerId}>
                          <td>
                            <div className="stack" style={{ gap: 2 }}>
                              <strong>{displayOrganizationName(r.name)}</strong>
                              <span className="meta">
                                {/* "Shipping line, not asked on this lane before" already says the type. */}
                                {r.reason?.startsWith(type)
                                  ? r.reason
                                  : `${type}${r.reason ? ` · ${r.reason}` : ''}`}
                              </span>
                              {reply?.source === 'simulated' ? (
                                <span className="meta">Simulated reply</span>
                              ) : null}
                              {reply?.source === 'pasted' || reply?.source === 'screenshot' ? (
                                <span className="meta">Added by hand from WhatsApp</span>
                              ) : null}
                              {flags.length ? <FlagList flags={flags} /> : null}
                              {offer ? <OfferDetails offer={offer} day={day} /> : null}
                            </div>
                          </td>
                          <td className="r num">
                            {reply ? (
                              <strong>{allIn(reply)}</strong>
                            ) : (
                              <span className="meta">
                                {status.label === 'Declined' ? 'Declined' : 'No reply yet'}
                              </span>
                            )}
                          </td>
                          <td>{offer ? stated(offer.validUntil, day) : '—'}</td>
                          <td>{offer ? stated(offer.transitDays, (d) => `${d} days`) : '—'}</td>
                          <td>{offer ? stated(offer.freeDays, (d) => `${d} days`) : '—'}</td>
                          <td>
                            <div className="stack" style={{ gap: 6 }}>
                              <Badge tone={status.tone}>{status.label}</Badge>
                              {p.canAct &&
                              open &&
                              reply &&
                              !used &&
                              (reply.allInMinor !== null || reply.totalMinor !== null) ? (
                                <UseOfferButton
                                  quoteId={p.quote.id}
                                  rateRequestId={p.request.id}
                                  responseId={reply.id}
                                  actingAs={p.actingAs}
                                />
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </DesktopOnly>

              <MobileOnly>
                <ul className="group plain-list" aria-label={`Offers: ${title}`}>
                  {group.map(({ r, reply, offer, flags, status, used }) => (
                    <li key={r.partnerId} className="item stack" style={{ alignItems: 'stretch', gap: 6 }}>
                      <span
                        className="row-main"
                        style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}
                      >
                        <span className="item-title">{displayOrganizationName(r.name)}</span>
                        <Badge tone={status.tone}>{status.label}</Badge>
                      </span>
                      <span className="meta num">
                        {reply
                          ? `${allIn(reply)} all-in${offer?.transitDays.value ? ` · ${offer.transitDays.value} days` : ''}${offer?.validUntil.value ? ` · valid to ${day(offer.validUntil.value)}` : ''}`
                          : (r.reason ?? 'No reply yet')}
                      </span>
                      {reply?.source === 'simulated' ? <span className="meta">Simulated reply</span> : null}
                      {flags.length ? <FlagList flags={flags} /> : null}
                      {offer ? <OfferDetails offer={offer} day={day} /> : null}
                      {p.canAct &&
                      open &&
                      reply &&
                      !used &&
                      (reply.allInMinor !== null || reply.totalMinor !== null) ? (
                        <UseOfferButton
                          quoteId={p.quote.id}
                          rateRequestId={p.request.id}
                          responseId={reply.id}
                          actingAs={p.actingAs}
                        />
                      ) : null}
                    </li>
                  ))}
                </ul>
              </MobileOnly>
            </div>
          );
        })}

      {p.canAct && !notSent && asked.length > 0 ? (
        <AddReplyForm
          quoteId={p.quote.id}
          rateRequestId={p.request.id}
          suppliers={(pending.length ? pending : asked).map((r) => ({
            id: r.partnerId,
            name: displayOrganizationName(r.name),
          }))}
          actingAs={p.actingAs}
        />
      ) : null}
      {p.canAskFresh ? <GetFreshRatesButton quoteId={p.quote.id} actingAs={p.actingAs} again /> : null}
    </Section>
  );
}

/** An offer's part in its own currency or currencies, as the supplier gave it ("USD 2,360 + AED 275"). */
function partTotal(offer: Offer, part: 'freight' | 'surcharge' | 'local'): string {
  const lines = offer.lines.filter((l) =>
    part === 'local'
      ? l.kind === 'origin_charge' || l.kind === 'destination_charge'
      : part === 'freight'
        ? l.kind === 'freight'
        : l.kind === 'surcharge' || l.kind === 'other',
  );
  if (lines.length === 0) return part === 'local' && offer.localChargesIncluded ? 'Included' : 'Not stated';
  const byCurrency = new Map<string, number>();
  for (const l of lines) byCurrency.set(l.currency, (byCurrency.get(l.currency) ?? 0) + l.amountMinor);
  // Per unit as quoted: the all-in column holds the shipment's total.
  return [...byCurrency].map(([c, v]) => formatMoney(v, c)).join(' + ');
}

function FlagList({ flags }: { flags: OfferFlag[] }) {
  return (
    <ul className="plain-list stack" style={{ gap: 2, margin: 0 }} aria-label="Flags">
      {flags.map((f) => (
        <li key={f.code}>
          <StatusDot tone={FLAG_TONE[f.level] ?? 'muted'}>{f.text}</StatusDot>
        </li>
      ))}
    </ul>
  );
}

/** Every line and term of the offer with the supplier's own words; what they did not say is "Not stated". */
function OfferDetails({ offer, day }: { offer: Offer; day: (iso: string) => string }) {
  const kindWord: Record<string, string> = {
    freight: 'Freight',
    surcharge: 'Surcharge',
    origin_charge: 'Origin',
    destination_charge: 'Destination',
    other: 'Other',
  };
  const terms: Array<[string, string, string | null]> = [
    ['Routing', offer.via.value ? `via ${offer.via.value}` : 'Not stated', offer.via.source],
    ['Trucking leg', offer.truckingLeg.value ?? 'Not stated', offer.truckingLeg.source],
    ['Free days', stated(offer.freeDays, (d) => `${d} days`), offer.freeDays.source],
    ['Transit', stated(offer.transitDays, (d) => `${d} days`), offer.transitDays.source],
    ['Valid to', stated(offer.validUntil, day), offer.validUntil.source],
  ];
  return (
    <details className="offer-detail">
      <summary className="meta">The supplier’s words</summary>
      <p className="meta" style={{ margin: '6px 0' }}>
        <Term tip={FREIGHT_TERMS.freight}>Freight</Term> {partTotal(offer, 'freight')} ·{' '}
        <Term tip={FREIGHT_TERMS.surcharge}>surcharges</Term> {partTotal(offer, 'surcharge')} ·{' '}
        <Term tip={FREIGHT_TERMS.localCharges}>local charges</Term> {partTotal(offer, 'local')}, as quoted
      </p>
      <table className="tbl compact" aria-label="Offer lines">
        <tbody>
          {offer.lines.map((l, i) => (
            <tr key={i}>
              <td className="meta">{kindWord[l.kind] ?? l.kind}</td>
              <td>{l.name}</td>
              <td className="r num">
                {formatMoney(l.amountMinor, l.currency)} {BASIS[l.basis] ?? l.basis}
              </td>
              <td>
                {l.source ? <mark>{l.source}</mark> : <span className="meta">Not found in the text</span>}
              </td>
            </tr>
          ))}
          {terms.map(([label, value, source]) => (
            <tr key={label}>
              <td className="meta">{label}</td>
              <td colSpan={2}>{value}</td>
              <td>{source ? <mark>{source}</mark> : null}</td>
            </tr>
          ))}
          {offer.exclusions.length || offer.conditions.length ? (
            <tr>
              <td className="meta">Conditions</td>
              <td colSpan={3}>{[...offer.conditions, ...offer.exclusions].join(' · ')}</td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </details>
  );
}
