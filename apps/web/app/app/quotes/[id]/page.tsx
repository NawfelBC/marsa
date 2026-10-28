import { forwardedSenderNote } from '@marsa/core/forwarding';
import { isRoleInPackage } from '@marsa/core/crew';
import { formatAmount, formatMoney } from '@marsa/core/format';
import { clockTime, shortDate } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import { cardState, laneText, weightText, customerAskedFrom } from '@marsa/core/pipeline';
import { canRecordQuoteOutcome } from '@marsa/core/roles';
import { quotesRepo, rateRequestsRepo, tenantsRepo } from '@marsa/db';
import {
  Button,
  Card,
  Chip,
  DataTable,
  DesktopOnly,
  EmptyState,
  Field,
  FieldGrid,
  KeyValue,
  MobileList,
  MobileListItem,
  MobileOnly,
  Stack,
  Timeline,
} from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { HistorySection } from '../../_components/history';
import { AppScreen } from '../../_shell/screen';
import { quoteTimeline } from '../_lib/view';
import { suggestionView } from '../_lib/outcome';
import { OutcomeForms } from '../forms';
import { RepriceButton } from '../reprice';

export const metadata: Metadata = { title: 'Quote' };

// One quote (02 §2.9 quote detail): its status timeline, the options and their breakdown, partner
// rates when the Procurement Officer asked for them, the conversation, and the outcome controls.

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

const TONE = { accent: 'accent', ok: 'ok', warn: 'warn', muted: 'muted' } as const;
// The statuses the repository lets a person decide (a draft waiting for approval is decided there).
const OPEN_FOR_OUTCOME = ['draft', 'sent', 'expired'];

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
  const [activity, rateRequest] = await Promise.all([
    quotesRepo.quoteActivity(scope, quote.id, quote.requestMessageId),
    rateRequestsRepo.requestForQuote(scope, quote.id),
  ]);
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
  const lane = laneText({ ...quote, cargo }, tenant.country);
  const options = quote.options as Option[];
  const when = (d: Date | null) => (d ? `${shortDate(d, tz)}, ${clockTime(d, tz)}` : '—');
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

  const optionsCard = (
    <Card as="section" aria-label="Options">
      <Stack gap={10}>
        <h2 className="m-h3">Options</h2>
        {options.length === 0 ? (
          <EmptyState>
            {rateRequest ? 'The price comes from the partners’ rates once they answer.' : 'No price yet.'}
          </EmptyState>
        ) : (
          <>
            <DesktopOnly>
              <DataTable
                caption="Options and breakdown"
                rows={rows}
                rowKey={(r) => r.key}
                columns={[
                  {
                    key: 'line',
                    header: 'Line',
                    render: (r) => (r.strong ? <strong>{r.label}</strong> : r.label),
                  },
                  ...options.map((o, i) => ({
                    key: `o${i}`,
                    // Name over routing, as on the approval (B140): one long line per option made the
                    // table wider than its card at 1024px.
                    header: (() => {
                      const [name, ...rest] = (o.label ?? `Option ${i + 1}`).split(' · ');
                      const tags = [
                        ...rest,
                        o.recommended ? 'recommended' : null,
                        quote.selectedOptionIndex === i ? 'taken' : null,
                      ].filter(Boolean);
                      return (
                        <span className="ap-opt">
                          <span>{name}</span>
                          {tags.length > 0 ? (
                            <>
                              {/* Read as one name: "Option B · via Doha · taken". */}
                              <span className="m-sr"> · </span>
                              <span className="ap-opt-detail">{tags.join(' · ')}</span>
                            </>
                          ) : null}
                        </span>
                      );
                    })(),
                    align: 'right' as const,
                    highlight:
                      quote.selectedOptionIndex === i ||
                      (quote.selectedOptionIndex === null && o.recommended === true),
                    render: (r: Row) => r.values[i] ?? '—',
                  })),
                ]}
              />
            </DesktopOnly>
            {/* A column per option is wider than a phone: one block per option, its lines below it. */}
            <MobileOnly>
              <Stack gap={10}>
                {options.map((o, i) => {
                  const taken = quote.selectedOptionIndex === i;
                  const picked = taken || (quote.selectedOptionIndex === null && o.recommended === true);
                  return (
                    <section
                      key={o.id ?? i}
                      className={picked ? 'm-inset qp-option is-on' : 'm-inset qp-option'}
                      aria-label={o.label ?? `Option ${i + 1}`}
                    >
                      <div className="qp-option-head">
                        <span className="m-h3">{o.label ?? `Option ${i + 1}`}</span>
                        {taken ? (
                          <Chip tone="ok">Taken</Chip>
                        ) : o.recommended ? (
                          <Chip tone="accent">Recommended</Chip>
                        ) : null}
                      </div>
                      {rows.map((r) => (
                        <KeyValue
                          key={r.key}
                          label={r.label}
                          value={
                            r.strong ? (
                              <span style={{ color: 'var(--accent-text)' }}>{r.values[i] ?? '—'}</span>
                            ) : (
                              (r.values[i] ?? '—')
                            )
                          }
                        />
                      ))}
                    </section>
                  );
                })}
              </Stack>
            </MobileOnly>
          </>
        )}
      </Stack>
    </Card>
  );

  // Drafted, not yet approved: nobody has been asked, so no partner is "waiting" and no deadline runs.
  const ratesNotSent = rateRequest?.status === 'drafted';
  // One row per partner asked: its reply (rate, transit) and where it stands.
  const partnerRows = recipients.map((r) => {
    const reply = responses.find((x) => x.partnerId === r.partnerId);
    return {
      partnerId: r.partnerId,
      name: displayOrganizationName(r.name),
      rate:
        reply?.totalMinor !== null && reply?.totalMinor !== undefined && reply.currency
          ? formatMoney(reply.totalMinor, reply.currency)
          : '—',
      transit: reply?.transitDays ? `${reply.transitDays} days` : '—',
      status: ratesNotSent ? (
        <Chip tone="muted">Not sent yet</Chip>
      ) : reply?.isBest ? (
        <Chip tone="ok">Best</Chip>
      ) : r.status === 'replied' ? (
        <Chip tone="muted">Replied</Chip>
      ) : r.status === 'declined' ? (
        <Chip tone="muted">Declined</Chip>
      ) : (
        <Chip tone="warn">Waiting</Chip>
      ),
      priced: reply?.totalMinor !== null && reply?.totalMinor !== undefined,
    };
  });
  const ratesCard = rateRequest ? (
    <Card as="section" aria-label="Partner rates">
      <Stack gap={10}>
        <div className="m-head">
          <h2 className="m-h3">Partner rates</h2>
          <span className="m-desc">
            <span className="m-mono">{rateRequest.ref}</span> ·{' '}
            {ratesNotSent ? (
              'not sent yet'
            ) : (
              <>
                {recipients.filter((r) => r.status === 'replied').length} of {recipients.length} in
                {rateRequest.deadlineAt ? ` · deadline ${when(rateRequest.deadlineAt)}` : ''}
              </>
            )}
          </span>
        </div>
        {ratesNotSent ? (
          <p className="m-desc" style={{ margin: 0 }}>
            The Procurement Officer drafted this request to {recipients.length} partner
            {recipients.length === 1 ? '' : 's'}. It goes out when someone approves it in{' '}
            <a href="/app/approvals">Approvals</a>; the reply deadline starts then.
          </p>
        ) : null}
        <DesktopOnly>
          <DataTable
            caption="Partner rates"
            rows={partnerRows}
            rowKey={(r) => r.partnerId}
            columns={[
              { key: 'partner', header: 'Partner', render: (r) => r.name },
              { key: 'rate', header: 'Rate', align: 'right', render: (r) => r.rate },
              { key: 'transit', header: 'Transit', render: (r) => r.transit },
              { key: 'status', header: 'Status', render: (r) => r.status },
            ]}
          />
        </DesktopOnly>
        {/* Four columns don't fit a phone: one card per partner, the status opposite its name. */}
        <MobileOnly>
          <MobileList label="Partner rates">
            {partnerRows.map((r) => (
              <MobileListItem
                key={r.partnerId}
                title={r.name}
                badge={r.status}
                desc={r.priced ? `${r.rate} · ${r.transit}` : 'No rate'}
              />
            ))}
          </MobileList>
        </MobileOnly>
      </Stack>
    </Card>
  ) : null;

  const conversationCard = (
    <Card as="section" aria-label="Conversation">
      <Stack gap={12}>
        <h2 className="m-h3">Conversation</h2>
        {activity.conversation.length === 0 ? (
          <EmptyState>No messages linked to this quote.</EmptyState>
        ) : (
          activity.conversation.map((m) => (
            <article
              key={m.id}
              className="m-inset"
              style={{ padding: 14 }}
              aria-label={m.subject ?? 'Message'}
            >
              <Stack gap={6}>
                <span className="m-meta">
                  {m.direction === 'inbound' ? (m.fromName ?? m.fromAddress ?? 'Customer') : 'Sent by us'} ·{' '}
                  {when(m.at)}
                  {forwardedSenderNote(m) ? ` · ${forwardedSenderNote(m)}` : ''}
                </span>
                {m.subject ? <span className="qp-name">{m.subject}</span> : null}
                {m.bodyText ? (
                  <p className="qp-line" style={{ margin: 0, whiteSpace: 'pre-wrap' }}>
                    {m.bodyText}
                  </p>
                ) : m.summary ? (
                  <p className="qp-line" style={{ margin: 0 }}>
                    {m.summary}
                  </p>
                ) : null}
              </Stack>
            </article>
          ))
        )}
      </Stack>
    </Card>
  );

  const side = (
    <>
      {quote.status === 'expired' && !quote.sentAt && quote.requestMessageId && canDecide ? (
        <Card as="section" aria-label="Expired before it was sent">
          <Stack gap={12}>
            <div className="m-stack" style={{ gap: 4 }}>
              <h2 className="m-h3">Expired before it was sent</h2>
              <span className="m-desc">The draft waited too long. Price it again with today’s rates.</span>
            </div>
            <RepriceButton quoteId={quote.id} actingAs={actingAs} />
          </Stack>
        </Card>
      ) : null}
      <Card as="section" aria-label="Status">
        <Stack gap={12}>
          <h2 className="m-h3">Status</h2>
          <Timeline label="Quote status" items={quoteTimeline(quote, activity.decisions, tz)} />
        </Stack>
      </Card>
      {canDecide ? (
        <Card as="section" aria-label="Outcome">
          <Stack gap={12}>
            <div className="m-stack" style={{ gap: 4 }}>
              <h2 className="m-h3">Outcome</h2>
              <span className="m-desc">When the customer answered by phone or in person.</span>
            </div>
            <OutcomeForms
              quoteId={quote.id}
              options={options.map((o, i) => ({
                index: i,
                label: `${o.label ?? `Option ${i + 1}`}${typeof o.totalMinor === 'number' ? ` · ${formatMoney(o.totalMinor, o.currency ?? tenant.currency)}` : ''}`,
              }))}
              shipmentRef={quote.shipmentRef}
              actingAs={actingAs}
              suggestion={suggestion}
            />
          </Stack>
        </Card>
      ) : null}
      <Card as="section" aria-label="Details">
        <FieldGrid>
          <Field label="Requested" value={when(quote.requestReceivedAt)} />
          <Field
            label="Valid until"
            value={quote.validUntil ? shortDate(new Date(`${quote.validUntil}T12:00:00Z`), tz) : '—'}
          />
          <Field label="Weight" value={weight ?? writtenWeight ?? '—'} />
          <Field label="Commodity" value={typeof cargo.commodity === 'string' ? cargo.commodity : '—'} />
          <Field
            label="Shipment"
            mono
            value={
              quote.shipmentRef ? (
                <a href={`/app/shipments/${quote.shipmentRef}`}>{quote.shipmentRef}</a>
              ) : (
                '—'
              )
            }
          />
          <Field
            label="Came by"
            value={
              quote.sourceChannel === 'whatsapp'
                ? 'WhatsApp'
                : quote.sourceChannel === 'manual'
                  ? 'Entered by hand'
                  : 'Email'
            }
          />
        </FieldGrid>
      </Card>
      <HistorySection
        scope={scope}
        subjectType="quote"
        subjectIds={[quote.id]}
        timeZone={tz}
        variant="desktop"
      />
    </>
  );

  return (
    <AppScreen
      active="quotes"
      mobile={{ title: quote.number, subtitle: customer, back: { href: '/app/quotes', label: 'Quotes' } }}
      shared={
        <>
          <div className="m-head" style={{ alignItems: 'flex-end' }}>
            <Stack gap={6}>
              <nav className="m-crumbs" aria-label="Breadcrumb">
                <a href="/app/quotes">Quotes</a>
                <span aria-hidden="true">/</span>
                <span className="m-mono">{quote.number}</span>
              </nav>
              <h1 className="m-h1">{customer}</h1>
              <p className="m-sub">
                <span className="m-mono">{quote.number}</span> · {lane}
                {weight ? ` · ${weight}` : ''}
              </p>
            </Stack>
            <div className="m-cluster" style={{ gap: 10 }}>
              <Chip tone={TONE[state.tone]}>{state.label}</Chip>
              {pending ? (
                <Button href={`/app/approvals/${pending.id}`} variant="primary">
                  {pending.kind === 'send_followup' ? 'Review the follow-up' : 'Review the draft'}
                </Button>
              ) : null}
            </div>
          </div>
          {notice ? (
            <Chip tone="ok" role="status" style={{ alignSelf: 'flex-start' }}>
              {notice}
            </Chip>
          ) : null}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
            <div className="m-stack" style={{ gap: 16, flex: '2 1 520px', minWidth: 0 }}>
              {optionsCard}
              {ratesCard}
              {conversationCard}
            </div>
            <div className="m-stack" style={{ gap: 16, flex: '1 1 300px', minWidth: 0 }}>
              {side}
            </div>
          </div>
        </>
      }
    />
  );
}
