import type { MessageDraft } from '@marsa/core/approval-kinds';
import { CREW, isRoleInPackage } from '@marsa/core/crew';
import { forwardedSenderNote } from '@marsa/core/forwarding';
import { formatAmount, formatMoney } from '@marsa/core/format';
import { agoLabel, clockTime, formatDuration, shortDate, weekdayName } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import {
  amountText,
  cardState,
  customerAskedFrom,
  modeWord,
  revisionNote,
  routeText,
  weightText,
} from '@marsa/core/pipeline';
import { canRecordQuoteOutcome } from '@marsa/core/roles';
import { quotesRepo, rateRequestsRepo, supplierContactsRepo, tenantsRepo } from '@marsa/db';
import {
  Badge,
  Breadcrumbs,
  Button,
  DataTable,
  DesktopOnly,
  EmptyState,
  Fact,
  FactsStrip,
  KeyValue,
  MobileOnly,
  Section,
  StatusDot,
  Timeline,
  type Tone,
} from '@marsa/ui';
import { Clock, Send } from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { HistorySection } from '../../_components/history';
import { QuickApprove } from '../../approvals/_components/quick-approve';
import { AppScreen } from '../../_shell/screen';
import { suggestionView } from '../_lib/outcome';
import { quoteTimeline } from '../_lib/view';
import { OutcomeButtons, SuggestionNote } from '../forms';
import { RepriceButton } from '../reprice';
import { GetFreshRatesButton } from './supplier-forms';
import { SupplierRates } from './supplier-rates';
import { legRows, ownTariffWords } from '../_lib/legs';
import { planOf } from '@marsa/crew';
import { legPlanText } from '@marsa/core/freight';
import type { Mode } from '@marsa/core/enums';

export const metadata: Metadata = { title: 'Quote' };

// One quote (02 §2.9 quote detail, design/screens/QuoteDetail): the route and its state, the next step with
// the drafted message, the key facts, then the options and their breakdown, partner rates when the
// Procurement Officer asked for them, the conversation and the history; the customer and the status
// steps beside them. "Mark as won" / "Mark as lost" record an answer given outside Marsa.

type Option = {
  id?: string;
  label?: string;
  routing?: string;
  transitDays?: number;
  carrier?: string;
  totalMinor?: number;
  costMinor?: number;
  marginMinor?: number;
  currency?: string;
  recommended?: boolean;
  lines?: Array<{ label: string; basis?: string; sellMinor?: number }>;
};

// The statuses the repository lets a person decide (a draft waiting for approval is decided there).
const OPEN_FOR_OUTCOME = ['draft', 'sent', 'expired'];

const NEXT: Record<string, { title: (to: string) => string; review: string }> = {
  send_followup: { title: (to) => `Send the follow-up to ${to}`, review: 'Review the follow-up' },
  send_quote: { title: (to) => `Send the quote to ${to}`, review: 'Review the draft' },
  send_email: { title: (to) => `Ask ${to} for the missing details`, review: 'Review the question' },
  send_whatsapp: { title: (to) => `Ask ${to} for the missing details`, review: 'Review the question' },
};

const isDraft = (v: unknown): v is MessageDraft =>
  typeof v === 'object' && v !== null && typeof (v as { body?: unknown }).body === 'string';

export default async function QuotePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const { scope, user } = await requireAppUser(`/app/quotes/${id}`);
  const [tenant, now] = await Promise.all([tenantsRepo.getTenant(scope), businessNow(scope)]);
  if (!isRoleInPackage('pricing_officer', tenant.package)) notFound();
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const quote = await quotesRepo.getQuoteDetail(scope, id);
  if (!quote) notFound();
  const tz = tenant.timezone;
  const [activity, rateRequest, revisions, parent] = await Promise.all([
    quotesRepo.quoteActivity(scope, quote.id, quote.requestMessageId),
    rateRequestsRepo.requestForQuote(scope, quote.id),
    quotesRepo.latestRevisionsOf(scope, [quote.id]),
    quote.parentQuoteId ? quotesRepo.getQuoteDetail(scope, quote.parentQuoteId) : null,
  ]);
  const revision = revisions.get(quote.id) ?? null;
  const [recipients, responses] = rateRequest
    ? await Promise.all([
        rateRequestsRepo.requestByRef(scope, rateRequest.ref).then((r) => r?.recipients ?? []),
        rateRequestsRepo.responsesOf(scope, rateRequest.id),
      ])
    : [[], []];
  const pending = activity.decisions.find((d) => d.status === 'pending');
  const state = cardState(
    {
      ...quote,
      followupDrafted: activity.decisions.some((d) => d.kind === 'send_followup' && d.status === 'pending'),
      customerAsked: customerAskedFrom(activity.decisions),
      customerReply: null,
      partnerRates: rateRequest
        ? { replied: recipients.filter((r) => r.status === 'replied').length, asked: recipients.length }
        : null,
    },
    now,
    tz,
  );
  const customer = quote.customerName ? displayOrganizationName(quote.customerName) : 'Customer to confirm';
  const cargo = quote.cargo as Record<string, unknown>;
  const weight = weightText(
    quote.chargeableWeightKg === null
      ? typeof cargo.grossWeightKg === 'number'
        ? cargo.grossWeightKg
        : null
      : Number(quote.chargeableWeightKg),
  );
  // Not priced yet (details missing): the weight as the customer wrote it, read by the AI and not checked,
  // so it is shown as their words, never as a figure Marsa computed (01 principle: no AI number as a fact).
  const evidence = quote.extractedEvidence as Record<string, { value?: unknown } | undefined>;
  const writtenWeight =
    weight === null && typeof evidence.grossWeight?.value === 'number'
      ? `${evidence.grossWeight.value}${typeof evidence.grossWeightUnit?.value === 'string' ? ` ${evidence.grossWeightUnit.value}` : ''} as written`
      : null;
  const lane = { ...quote, cargo };
  const route = routeText(lane);
  const mode = modeWord(lane);
  const title =
    quote.originName || quote.originCode
      ? `${mode ? `${mode} freight, ` : ''}${route}`
      : `Quote ${quote.number}`;
  const options = quote.options as Option[];
  const when = (d: Date | null) =>
    d ? `${weekdayName(d, tz)} ${shortDate(d, tz)}, ${clockTime(d, tz)}` : '—';
  const actingAs = user.operator ? user.name : null;
  const canDecide = canRecordQuoteOutcome(user) && OPEN_FOR_OUTCOME.includes(quote.status);
  const suggestion = suggestionView(quote.suggestedOutcome, options);
  // After "Mark won" / "Mark lost" (only when the quote really is decided that way).
  const opened = query.opened && /^[A-Z0-9-]{3,40}$/.test(query.opened) ? query.opened : null;
  const notice =
    query.marked === 'won' && quote.status === 'won'
      ? `Marked won.${opened ? ` Shipment ${opened} is open.` : ''}`
      : query.marked === 'lost' && quote.status === 'lost'
        ? 'Marked lost.'
        : null;

  const badgeTone: Tone = state.tone;
  const header = (
    <header className="stack" style={{ gap: 10 }}>
      <DesktopOnly>
        <Breadcrumbs items={[{ label: 'Quotes', href: '/app/quotes' }, { label: quote.number }]} />
      </DesktopOnly>
      <div className="detail-head">
        <div className="stack" style={{ gap: 6, minWidth: 0 }}>
          <div className="cluster" style={{ gap: 10 }}>
            <h1 className="h1 detail-title">{title}</h1>
            <Badge tone={badgeTone}>{state.detail ?? state.label}</Badge>
          </div>
          <div className="qd-meta">
            {quote.customerId ? (
              <a href={`/app/customers/${quote.customerId}`} className="qd-who">
                {customer}
              </a>
            ) : (
              <span className="qd-who">{customer}</span>
            )}
            {quote.request?.fromName ? <span>{quote.request.fromName}</span> : null}
            <span className="c-muted">
              {quote.sentAt
                ? `Sent ${when(quote.sentAt)}${quote.request?.mailbox ? ` from ${quote.request.mailbox}` : ''}`
                : `Requested ${when(quote.requestReceivedAt)}`}
            </span>
          </div>
        </div>
        {canDecide ? (
          <div className="cluster" style={{ gap: 8 }}>
            <OutcomeButtons
              quoteId={quote.id}
              options={options.map((o, i) => ({
                index: i,
                label: `${o.label ?? `Option ${i + 1}`}${typeof o.totalMinor === 'number' ? ` · ${formatMoney(o.totalMinor, o.currency ?? tenant.currency)}` : ''}`,
              }))}
              shipmentRef={quote.shipmentRef}
              actingAs={actingAs}
              suggestion={suggestion}
            />
          </div>
        ) : null}
      </div>
    </header>
  );

  // The decision waiting on this quote, with its drafted message beside it.
  const message = pending && isDraft(pending.payload.message) ? pending.payload.message : null;
  const to =
    message && message.channel === 'email'
      ? (message.to[0]?.name ?? message.to[0]?.email ?? customer)
      : customer;
  const next = pending
    ? (NEXT[pending.kind] ?? { title: () => 'A decision is waiting', review: 'Review it' })
    : null;
  const nextStep =
    pending && next ? (
      <section className="panel next-step" aria-label="Next step">
        <div className="next-main">
          <span className="next-label due">
            <Clock size={14} strokeWidth={1.9} aria-hidden />
            Next step
          </span>
          <h2 className="next-title">{next.title(to)}</h2>
          <p className="next-why">
            {state.detail && pending.kind === 'send_followup' ? `${state.detail}. ` : ''}
            {CREW[pending.crewRoleKey].title} drafted it {agoLabel(pending.createdAt, now)}.
          </p>
          <div className="cluster" style={{ gap: 8, marginTop: 4 }}>
            {user.operator ? (
              <Button variant="primary" href={`/app/approvals/${pending.id}`}>
                {next.review}
              </Button>
            ) : (
              <QuickApprove
                id={pending.id}
                label="Approve & send"
                icon={<Send size={15} strokeWidth={1.8} aria-hidden />}
                next={`/app/quotes/${quote.id}`}
              />
            )}
            <Button href={`/app/approvals/${pending.id}`}>Edit</Button>
          </div>
        </div>
        {message ? (
          <div className="next-draft">
            <span className="meta">
              To{' '}
              {message.channel === 'email'
                ? message.to.map((r) => (r.name ? `${r.name} <${r.email}>` : r.email)).join(', ')
                : customer}
            </span>
            {message.channel === 'email' && message.subject ? (
              <span className="next-subject">{message.subject}</span>
            ) : null}
            <div className="next-letter" dir="auto">
              {message.body.split(/\n\s*\n/).map((p, i) => (
                <p key={i}>{p}</p>
              ))}
            </div>
          </div>
        ) : null}
      </section>
    ) : null;

  // A sent quote stays as the customer has it; a revision (a carrier's new surcharge, a better price) is a
  // quote of its own, so each page points to the other.
  const note = revision ? revisionNote(quote, revision) : null;
  const revisionLine =
    revision && note ? (
      <p role="status" className="ap-note">
        <StatusDot tone={revision.approvalId ? 'warn' : 'info'}>
          Revised as{' '}
          <a href={`/app/quotes/${revision.id}`} className="lnk mono">
            {revision.number}
          </a>
          {note.price ? `: ${note.price}${note.change ? `, ${note.change}` : ''}` : ''}, {note.state}.
          {revision.approvalId ? (
            <>
              {' '}
              <a href={`/app/approvals/${revision.approvalId}`} className="lnk">
                Review it
              </a>
            </>
          ) : null}
        </StatusDot>
      </p>
    ) : parent ? (
      <p className="ap-note meta">
        Revises{' '}
        <a href={`/app/quotes/${parent.id}`} className="lnk mono">
          {parent.number}
        </a>
        , which the customer has as sent.
      </p>
    ) : null;

  const facts = (
    <FactsStrip variant="text">
      <Fact label="Route" value={route} />
      <Fact label="Mode" value={mode ?? '—'} />
      <Fact
        label="Quoted price"
        value={<span className="num">{amountText(options, quote.selectedOptionIndex) ?? '—'}</span>}
      />
      <Fact label="Requested" value={when(quote.requestReceivedAt)} />
      <Fact
        label="First reply"
        value={
          <span className="num">
            {quote.firstReplySeconds === null ? '—' : formatDuration(quote.firstReplySeconds)}
          </span>
        }
      />
    </FactsStrip>
  );

  const lineLabels = [...new Set(options.flatMap((o) => (o.lines ?? []).map((l) => l.label)))];
  type Row = { key: string; label: string; values: Array<string | null>; strong?: boolean };
  const rows: Row[] = [
    ...lineLabels.map((label, i) => ({
      key: `l${i}`,
      label,
      values: options.map((o) => {
        const line = o.lines?.find((l) => l.label === label);
        return line?.sellMinor !== undefined
          ? formatAmount(line.sellMinor, o.currency ?? tenant.currency)
          : null;
      }),
    })),
    {
      key: 'transit',
      label: 'Transit',
      values: options.map((o) =>
        o.transitDays ? `${o.transitDays} day${o.transitDays === 1 ? '' : 's'}` : null,
      ),
    },
    {
      key: 'total',
      label: 'Price to customer',
      strong: true,
      values: options.map((o) =>
        typeof o.totalMinor === 'number' ? formatMoney(o.totalMinor, o.currency ?? tenant.currency) : null,
      ),
    },
  ];
  const optionName = (o: Option, i: number) => {
    const [name, ...rest] = (o.label ?? `Option ${i + 1}`).split(' · ');
    const tags = [
      ...rest,
      o.recommended ? 'recommended' : null,
      quote.selectedOptionIndex === i ? 'taken' : null,
    ].filter(Boolean);
    return { name: name!, tags };
  };

  const optionsSection = (
    <Section title="Options">
      {options.length === 0 ? (
        <div className="panel">
          <EmptyState title="No price yet">
            {rateRequest
              ? 'The price comes from the partners’ rates once they answer.'
              : 'The Pricing Officer is on it.'}
          </EmptyState>
        </div>
      ) : (
        <>
          <DesktopOnly>
            <div className="panel tbl-wrap">
              <DataTable
                caption="Options and breakdown"
                density="compact"
                rows={rows}
                rowKey={(r) => r.key}
                columns={[
                  {
                    key: 'line',
                    header: 'Line',
                    render: (r) => (r.strong ? <strong>{r.label}</strong> : r.label),
                  },
                  ...options.map((o, i) => {
                    const { name, tags } = optionName(o, i);
                    return {
                      key: `o${i}`,
                      // Name over routing (B140): one long line per option made the table too wide at 1024.
                      header: (
                        <span className="opt-head">
                          <span>{name}</span>
                          {tags.length > 0 ? (
                            <>
                              {/* Read as one name: "Option B · via Doha · taken". */}
                              <span className="sr-only"> · </span>
                              <span className="meta">{tags.join(' · ')}</span>
                            </>
                          ) : null}
                        </span>
                      ),
                      align: 'right' as const,
                      render: (r: Row) => r.values[i] ?? '—',
                    };
                  }),
                ]}
              />
            </div>
          </DesktopOnly>
          {/* A column per option is wider than a phone: one block per option, its lines below it. */}
          <MobileOnly>
            <div className="stack" style={{ gap: 10 }}>
              {options.map((o, i) => {
                const taken = quote.selectedOptionIndex === i;
                return (
                  <section
                    key={o.id ?? i}
                    className="group pad-m stack"
                    style={{ gap: 8 }}
                    aria-label={o.label ?? `Option ${i + 1}`}
                  >
                    <div className="kpi-line nowrap">
                      <b className="kpi-name">{o.label ?? `Option ${i + 1}`}</b>
                      {taken ? (
                        <Badge tone="ok">Taken</Badge>
                      ) : o.recommended ? (
                        <Badge tone="accent">Recommended</Badge>
                      ) : null}
                    </div>
                    <KeyValue
                      items={rows.map((r) => ({
                        key: r.key,
                        label: r.label,
                        value: r.strong ? (
                          <strong className="num">{r.values[i] ?? '—'}</strong>
                        ) : (
                          <span className="num">{r.values[i] ?? '—'}</span>
                        ),
                      }))}
                    />
                  </section>
                );
              })}
            </div>
          </MobileOnly>
        </>
      )}
    </Section>
  );

  // Supplier rates (M15): the request, every supplier's offer compared, and "Get fresh rates".
  const procurementOn = (await tenantsRepo.crewMode(scope, 'procurement_officer')) === 'normal';
  const canAskFresh =
    procurementOn &&
    canRecordQuoteOutcome(user) &&
    ['draft', 'needs_rates', 'pending_approval', 'sent'].includes(quote.status) &&
    Boolean(quote.mode && quote.destinationCode) &&
    (!rateRequest || rateRequest.status === 'closed');
  const [rules, suppliers] = rateRequest
    ? await Promise.all([tenantsRepo.getRules(scope), rateRequestsRepo.supplierCandidates(scope)])
    : [null, []];
  // "Change contact" while the batch waits (B271): each asked supplier's active contacts with an email.
  const contactOptions =
    rateRequest?.status === 'drafted' && canRecordQuoteOutcome(user)
      ? Object.fromEntries(
          [
            ...(await supplierContactsRepo.routableContacts(
              scope,
              recipients.map((r) => r.partnerId),
            )),
          ].map(([org, list]) => [
            org,
            list
              .filter((c) => c.active && c.email)
              .sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name))
              .map((c) => ({ id: c.id, name: c.name, email: c.email! })),
          ]),
        )
      : null;
  const plan = rateRequest ? planOf(rateRequest.legs) : null;
  const planMode = (quote.mode ?? 'sea_fcl') as Mode;
  const ratesSection =
    rateRequest && plan ? (
      <SupplierRates
        plan={plan}
        planText={legPlanText(plan, planMode, tenant.country)}
        legRows={legRows(
          plan,
          planMode,
          tenant.country,
          recipients.map((r) => ({ leg: r.leg, name: displayOrganizationName(r.name) })),
        )}
        legEdit={
          rateRequest.status === 'drafted' && canRecordQuoteOutcome(user)
            ? {
                quoteId: quote.id,
                plan,
                ownTariff: ownTariffWords(rules!.procurement.ownTariff, planMode),
                actingAs,
              }
            : null
        }
        quote={{
          id: quote.id,
          number: quote.number,
          status: quote.status,
          betterRateResponseId: quote.betterRateResponseId,
        }}
        request={{
          id: rateRequest.id,
          ref: rateRequest.ref,
          status: rateRequest.status,
          deadlineAt: rateRequest.deadlineAt,
          chosenResponseId: rateRequest.chosenResponseId,
          recommendation: rateRequest.recommendation,
        }}
        recipients={recipients}
        contactOptions={contactOptions}
        responses={responses}
        supplierTags={Object.fromEntries(suppliers.map((c) => [c.id, { tags: c.tags, kind: c.kind }]))}
        currency={tenant.currency}
        fx={{ rates: rules!.invoices.fx.rates, updatedAt: rules!.invoices.fx.updatedAt }}
        timeZone={tz}
        canAct={canRecordQuoteOutcome(user)}
        actingAs={actingAs}
        canAskFresh={canAskFresh}
      />
    ) : canAskFresh ? (
      <Section title="Supplier rates">
        <p className="meta" style={{ margin: 0 }}>
          Ask your carriers and agents for a fresh price on this lane. The requests come to Approvals first.
        </p>
        <GetFreshRatesButton quoteId={quote.id} actingAs={actingAs} />
      </Section>
    ) : null;

  const conversation = (
    <Section title="Conversation">
      {activity.conversation.length === 0 ? (
        <div className="panel">
          <EmptyState title="No messages linked to this quote" />
        </div>
      ) : (
        <div className="stack" style={{ gap: 10 }}>
          {activity.conversation.map((m) => (
            <article
              key={m.id}
              className="panel pad stack"
              style={{ gap: 6 }}
              aria-label={m.subject ?? 'Message'}
            >
              <span className="meta">
                {m.direction === 'inbound' ? (m.fromName ?? m.fromAddress ?? 'Customer') : 'Sent by us'} ·{' '}
                {when(m.at)}
                {forwardedSenderNote(m) ? ` · ${forwardedSenderNote(m)}` : ''}
              </span>
              {m.subject ? <span className="next-subject">{m.subject}</span> : null}
              {m.bodyText || m.summary ? (
                <p className="next-letter" dir="auto">
                  {m.bodyText ?? m.summary}
                </p>
              ) : null}
            </article>
          ))}
        </div>
      )}
    </Section>
  );

  const aside = (
    <>
      {quote.status === 'expired' && !quote.sentAt && quote.requestMessageId && canDecide ? (
        <Section title="Expired before it was sent">
          <span className="meta">The draft waited too long. Price it again with today’s rates.</span>
          <RepriceButton quoteId={quote.id} actingAs={actingAs} />
        </Section>
      ) : null}
      <Section title={customer}>
        <KeyValue
          items={[
            { label: 'Weight', value: <span className="num">{weight ?? writtenWeight ?? '—'}</span> },
            { label: 'Commodity', value: typeof cargo.commodity === 'string' ? cargo.commodity : '—' },
            {
              label: 'Valid until',
              value: quote.validUntil ? shortDate(new Date(`${quote.validUntil}T12:00:00Z`), tz) : '—',
            },
            {
              label: 'Came by',
              value:
                quote.sourceChannel === 'whatsapp'
                  ? 'WhatsApp'
                  : quote.sourceChannel === 'manual'
                    ? 'Entered by hand'
                    : 'Email',
            },
            {
              label: 'Shipment',
              value: quote.shipmentRef ? (
                <a href={`/app/shipments/${quote.shipmentRef}`} className="lnk num">
                  {quote.shipmentRef}
                </a>
              ) : (
                '—'
              ),
            },
          ]}
        />
      </Section>
      <Section title="Status">
        <Timeline label="Quote status" items={quoteTimeline(quote, activity.decisions, tz)} />
      </Section>
    </>
  );

  return (
    <AppScreen
      active="quotes"
      mainClassName="tight"
      mobile={{ title: quote.number, subtitle: customer, back: { href: '/app/quotes', label: 'Quotes' } }}
      shared={
        <>
          {header}
          {notice ? (
            <p role="status" className="ap-note">
              <StatusDot tone="ok">{notice}</StatusDot>
            </p>
          ) : null}
          {suggestion && canDecide ? (
            <SuggestionNote quoteId={quote.id} suggestion={suggestion} actingAs={actingAs} />
          ) : null}
          {nextStep}
          {revisionLine}
          {facts}
          <div className="detail-cols">
            <div className="detail-main">
              {optionsSection}
              {ratesSection}
              {conversation}
              <HistorySection
                scope={scope}
                subjectType="quote"
                subjectIds={[quote.id]}
                timeZone={tz}
                variant="desktop"
              />
            </div>
            <aside className="detail-aside" aria-label="About this quote">
              {aside}
            </aside>
          </div>
        </>
      }
    />
  );
}
