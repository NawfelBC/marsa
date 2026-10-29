import { CREW, isRoleInPackage } from '@marsa/core/crew';
import { formatMoney, formatNumber } from '@marsa/core/format';
import { clockTime, shortDate } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import { canRecordQuoteOutcome, seesFinancials } from '@marsa/core/roles';
import { grossMarginPercent, modeLabel, routeLabel } from '@marsa/core/shipments';
import { localDateString, localParts, startOfLocalDay } from '@marsa/core/time';
import {
  customersRepo,
  pipelineRepo,
  quotesRepo,
  shipmentViewsRepo,
  supplierInvoicesRepo,
  tenantsRepo,
} from '@marsa/db';
import {
  Avatar,
  Breadcrumbs,
  Button,
  DataTable,
  EmptyState,
  Fact,
  FactsStrip,
  IconTile,
  KeyValue,
  Section,
  StatusDot,
  Tabs,
} from '@marsa/ui';
import { BookOpen, Check, Coins, MessageCircle, Plus, Users } from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { dotTone } from '../../_components/tones';
import { AppScreen } from '../../_shell/screen';
import { loadDetail } from '../../invoices/_lib/detail';
import { cardView } from '../../quotes/_lib/view';
import { balanceText, companyInitials, marginRuleText, wonText } from '../_lib/view';
import { EditCustomerButton } from '../forms';

export const metadata: Metadata = { title: 'Customer' };

// One customer (02 §2.13, design/screens/CustomerDetail): the figures that matter, a cost never billed to
// them, then Overview / Shipments / Quotes / Invoices; beside them the contacts, the rules the crew follows
// for this customer and the money on the shipment that matters most. The WhatsApp conversation (02 §3.9)
// stays on the overview. Every figure comes from the database.

const LANGUAGE = { en: 'English', ar: 'Arabic' } as const;
const TABS = ['overview', 'shipments', 'quotes', 'invoices'] as const;
type Tab = (typeof TABS)[number];
/** Rows each list shows on the overview; its tab shows the rest. */
const OVERVIEW_ROWS = 5;
const QUOTES_TAB_ROWS = 20;
const SHIPMENTS_LIMIT = 50;

/** The customer's standing rules (organizations.flags) in words, as the crew applies them. */
const FLAG_RULES: Array<{ flag: keyof customersRepo.CustomerFlags; text: string }> = [
  {
    flag: 'requiresCertificateOfOrigin',
    text: 'Imports need a certificate of origin. The Documentation Officer adds it to every document checklist.',
  },
  { flag: 'requiresLegalisedDocs', text: 'Documents must be legalised.' },
  {
    flag: 'alwaysManualQuotes',
    text: 'Quotes are always prepared by a person. The Pricing Officer hands every request over.',
  },
  { flag: 'noAutoReminders', text: 'Left out of automatic payment reminders.' },
  { flag: 'optedOutWhatsApp', text: 'No WhatsApp messages: they asked not to be contacted there.' },
];

export default async function CustomerPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const tabParam = (await searchParams).tab;
  const asked: Tab = TABS.find((t) => t === tabParam) ?? 'overview';
  const { scope, user } = await requireAppUser(`/app/customers/${id}`);
  const [tenant, rules, now] = await Promise.all([
    tenantsRepo.getTenant(scope),
    tenantsRepo.getRules(scope),
    businessNow(scope),
  ]);
  const tz = tenant.timezone;
  const yearStart = startOfLocalDay(new Date(`${localParts(now, tz).year}-01-01T12:00:00Z`), tz);
  const detail = await customersRepo.customerDetail(scope, id, localDateString(now, tz));
  if (!detail) notFound();
  const seesMoney = seesFinancials(user, rules.display.showFinancialsToOperations);
  // The Invoices tab is hidden from those who don't see money; typing its URL shows the overview.
  const tab: Tab = asked === 'invoices' && !seesMoney ? 'overview' : asked;
  const [conversation, stats, shipments, quotes, unposted] = await Promise.all([
    customersRepo.customerConversation(scope, id),
    quotesRepo.customerQuoteStats(scope, id, { now, timeZone: tz }),
    shipmentViewsRepo.listRows(scope, {
      filter: { customerId: id },
      pageSize: SHIPMENTS_LIMIT,
      now,
      timeZone: tz,
    }),
    pipelineRepo.listQuotes(scope, {
      view: 'all',
      period: { start: yearStart, end: now },
      filter: { customerId: id },
      page: 1,
      pageSize: tab === 'quotes' ? QUOTES_TAB_ROWS : OVERVIEW_ROWS,
    }),
    seesMoney ? supplierInvoicesRepo.unpostedOnCustomer(scope, id) : Promise.resolve([]),
  ]);
  // A cost on one of their shipments that a supplier billed and nobody billed on: the newest invoice that has one.
  let unbilled: {
    invoiceId: string;
    invoice: string;
    supplier: string;
    shipment: string | null;
    text: string;
    billingApprovalId: string | null;
  } | null = null;
  for (const invoiceId of unposted) {
    const inv = await loadDetail(scope, { id: invoiceId, rules, now, timeZone: tz });
    if (inv?.hint) {
      unbilled = {
        invoiceId,
        invoice: inv.number,
        supplier: inv.supplier,
        shipment: inv.shipmentRef,
        text: inv.hint.unbilled,
        billingApprovalId: inv.billingApprovalId,
      };
      break;
    }
  }

  const { org } = detail;
  const name = displayOrganizationName(org.name);
  const href = (t: Tab) => (t === 'overview' ? `/app/customers/${id}` : `/app/customers/${id}?tab=${t}`);
  const balance = balanceText(detail.balances, 'openMinor');
  const overdue = balanceText(detail.balances, 'overdueMinor');
  const won = wonText(stats.won, stats.quotesThisYear);
  const place = [org.city, org.country].filter(Boolean).join(', ');
  const canEdit = canRecordQuoteOutcome(user);
  const canQuote = canEdit && isRoleInPackage('pricing_officer', tenant.package);
  const actingAs = user.operator ? user.name : null;
  const quoteRows = quotes.rows.map((q) => cardView(q, now, tz, tenant.country));
  // "Money on KCS-10318": the first shipment in the list's order (most urgent first) with figures.
  const money = seesMoney
    ? shipments.rows
        .map((s) => ({ ref: s.ref, f: detail.financials.find((f) => f.shipmentId === s.id) }))
        .find((m) => m.f !== undefined)
    : undefined;

  const header = (
    <header className="stack" style={{ gap: 10 }}>
      <div className="only-desktop">
        <Breadcrumbs items={[{ label: 'Customers', href: '/app/customers' }, { label: name }]} />
      </div>
      <div className="detail-head">
        <div className="cluster" style={{ gap: 14, minWidth: 0, flexWrap: 'nowrap' }}>
          <Avatar initials={companyInitials(name)} className="cu-avatar" />
          <div className="stack" style={{ gap: 2, minWidth: 0 }}>
            <h1 className="h1 detail-title">{name}</h1>
            <span className="meta">{['Customer', place].filter(Boolean).join(' · ')}</span>
          </div>
        </div>
        {canEdit || canQuote ? (
          <div className="cluster" style={{ gap: 8 }}>
            {canEdit ? (
              <EditCustomerButton
                customer={{
                  id: org.id,
                  name: org.name,
                  emails: org.emails,
                  phones: org.phones,
                  preferredLanguage: org.preferredLanguage,
                  paymentTermsDays: org.paymentTermsDays,
                }}
                actingAs={actingAs}
              />
            ) : null}
            {canQuote ? (
              <Button variant="primary" href={`/app/quotes/new?customer=${org.id}`}>
                <Plus size={14} strokeWidth={2} aria-hidden="true" />
                New quote
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </header>
  );

  const facts = (
    <FactsStrip min={150}>
      <Fact label="Open shipments" value={formatNumber(shipments.total)} />
      <Fact label="Quotes this year" value={formatNumber(stats.quotesThisYear)} />
      <Fact label="Won" value={won ? `${formatNumber(stats.won)} (${won})` : '—'} />
      {seesMoney ? <Fact label="Balance due" value={balance ?? 'Nothing owed'} /> : null}
      {seesMoney ? (
        <Fact label="Overdue" value={overdue ?? 'None'} tone={overdue ? 'warn' : undefined} />
      ) : null}
      <Fact
        label="Payment terms"
        value={org.paymentTermsDays === null ? 'Not set' : `${formatNumber(org.paymentTermsDays)} days`}
      />
    </FactsStrip>
  );

  // Billing the cost is the Full-package Cost Controller's decision (D31); without one waiting, the
  // suggestion only points at the invoice.
  const suggestion = unbilled ? (
    <section className="panel cu-suggest" aria-label="Suggestion">
      <IconTile tone="warn">
        <Coins size={15} strokeWidth={1.8} />
      </IconTile>
      <div className="cu-suggest-main">
        <span className="cu-suggest-title">{unbilled.text}</span>
        <span className="meta">
          {[
            unbilled.shipment ? `On ${unbilled.shipment}` : null,
            `from ${unbilled.supplier} invoice ${unbilled.invoice}`,
          ]
            .filter(Boolean)
            .join(' · ')}
          .{unbilled.billingApprovalId ? " Add it to this customer's invoice?" : ''}
        </span>
      </div>
      <div className="cluster" style={{ gap: 8 }}>
        <Button variant="ghost" size="sm" href={`/app/invoices/${unbilled.invoiceId}`}>
          See invoice
        </Button>
        {unbilled.billingApprovalId ? (
          <Button size="sm" href={`/app/approvals/${unbilled.billingApprovalId}`}>
            Add to invoice
          </Button>
        ) : null}
      </div>
    </section>
  ) : null;

  const tabs = (
    <Tabs
      label="Customer sections"
      value={tab}
      items={[
        { id: 'overview', label: 'Overview', href: href('overview') },
        { id: 'shipments', label: 'Shipments', href: href('shipments'), count: shipments.total },
        { id: 'quotes', label: 'Quotes', href: href('quotes'), count: quotes.total },
        ...(seesMoney
          ? [
              {
                id: 'invoices',
                label: 'Invoices',
                href: href('invoices'),
                count: detail.unpaidInvoices.length,
              },
            ]
          : []),
      ]}
    />
  );

  const shipmentList = (limit: number | null, phone: boolean) => {
    const rows = limit === null ? shipments.rows : shipments.rows.slice(0, limit);
    const empty = (
      <EmptyState title="Nothing moving right now">
        Shipments appear here from the booking until they are delivered.
      </EmptyState>
    );
    if (phone)
      return rows.length === 0 ? (
        <div className="group">{empty}</div>
      ) : (
        <div className="group" role="region" aria-label="Shipment list">
          {rows.map((s) => (
            <a key={s.id} href={`/app/shipments/${s.ref}`} className="item item-col">
              <span className="item-top">
                <span className="item-title num">{s.ref}</span>
                <span className="meta num">{s.keyDate.label}</span>
              </span>
              <span className="meta">
                {routeLabel(s.originName, s.destinationName)} · {modeLabel(s.mode)}
              </span>
              <StatusDot tone={dotTone(s.state.tone)} className="tinted">
                {s.state.label}
              </StatusDot>
            </a>
          ))}
        </div>
      );
    return (
      <div className="panel tbl-wrap">
        <DataTable
          caption="Shipments"
          rows={rows}
          rowKey={(s) => s.id}
          rowHref={(s) => `/app/shipments/${s.ref}`}
          empty={empty}
          columns={[
            {
              key: 'ref',
              header: 'Shipment',
              strong: true,
              render: (s) => <span className="num">{s.ref}</span>,
            },
            {
              key: 'route',
              header: 'Route',
              render: (s) => (
                <>
                  {routeLabel(s.originName, s.destinationName)}{' '}
                  <span className="c-muted">· {modeLabel(s.mode)}</span>
                </>
              ),
            },
            {
              key: 'date',
              header: 'Key date',
              render: (s) => (
                <span className={s.keyDate.kind === 'location' ? undefined : 'num'}>{s.keyDate.label}</span>
              ),
            },
            {
              key: 'state',
              header: 'Status',
              render: (s) => <StatusDot tone={dotTone(s.state.tone)}>{s.state.label}</StatusDot>,
            },
          ]}
        />
      </div>
    );
  };

  const quoteList = (phone: boolean) => {
    const empty = (
      <EmptyState title="No quotes yet">
        The Pricing Officer drafts a quote for every request this customer sends.
      </EmptyState>
    );
    if (phone)
      return quoteRows.length === 0 ? (
        <div className="group">{empty}</div>
      ) : (
        <div className="group" role="region" aria-label="Quote list">
          {quoteRows.map((q) => (
            <a key={q.id} href={q.href} className="item item-col">
              <span className="item-top">
                <span className="item-title num">{q.number}</span>
                {q.amount ? <span className="num item-amt">{q.amount}</span> : null}
              </span>
              <span className="meta">{[q.route, q.mode].filter(Boolean).join(' · ')}</span>
              <StatusDot tone={dotTone(q.state.tone)} className="tinted">
                {q.stateLine}
              </StatusDot>
            </a>
          ))}
        </div>
      );
    return (
      <div className="panel tbl-wrap">
        <DataTable
          caption="Quotes"
          rows={quoteRows}
          rowKey={(q) => q.id}
          rowHref={(q) => q.href}
          empty={empty}
          columns={[
            {
              key: 'number',
              header: 'Quote',
              strong: true,
              render: (q) => <span className="num">{q.number}</span>,
            },
            {
              key: 'route',
              header: 'Route',
              render: (q) => (
                <>
                  {q.route}
                  {q.mode ? <span className="c-muted"> · {q.mode}</span> : null}
                </>
              ),
            },
            {
              key: 'price',
              header: 'Price',
              align: 'right',
              render: (q) => <span className="num">{q.amount ?? '—'}</span>,
            },
            {
              key: 'state',
              header: 'Status',
              render: (q) => <StatusDot tone={dotTone(q.state.tone)}>{q.stateLine}</StatusDot>,
            },
          ]}
        />
      </div>
    );
  };

  const invoiceList = (phone: boolean) => {
    const rows = detail.unpaidInvoices.map((i) => ({
      ...i,
      due: shortDate(new Date(`${i.dueDate}T12:00:00Z`), tz),
      amount: formatMoney(i.balanceMinor, i.currency),
    }));
    const empty = <EmptyState title="Nothing owed">Every invoice to this customer is paid.</EmptyState>;
    const state = (i: (typeof rows)[number]) =>
      i.status === 'disputed' ? (
        <StatusDot tone="warn">Disputed</StatusDot>
      ) : i.overdue ? (
        <StatusDot tone="warn">Overdue</StatusDot>
      ) : (
        <StatusDot tone="muted">{i.status === 'partially_paid' ? 'Partly paid' : 'Open'}</StatusDot>
      );
    if (phone)
      return rows.length === 0 ? (
        <div className="group">{empty}</div>
      ) : (
        <div className="group" role="region" aria-label="Invoice list">
          {rows.map((i) => (
            <div key={i.id} className="item item-col">
              <span className="item-top">
                <span className="item-title num">{i.number}</span>
                <span className="num item-amt">{i.amount}</span>
              </span>
              <span className="meta num">Due {i.due}</span>
              {state(i)}
            </div>
          ))}
        </div>
      );
    return (
      <div className="panel tbl-wrap">
        <DataTable
          caption="Unpaid invoices"
          rows={rows}
          rowKey={(i) => i.id}
          empty={empty}
          columns={[
            {
              key: 'number',
              header: 'Invoice',
              strong: true,
              render: (i) => <span className="num">{i.number}</span>,
            },
            { key: 'due', header: 'Due', render: (i) => <span className="num">{i.due}</span> },
            {
              key: 'amount',
              header: 'Balance',
              align: 'right',
              render: (i) => <span className="num">{i.amount}</span>,
            },
            { key: 'state', header: 'Status', render: state },
          ]}
        />
      </div>
    );
  };

  const when = (d: Date) => `${shortDate(d, tz)}, ${clockTime(d, tz)}`;
  const whatsapp = (
    <Section title="WhatsApp">
      <p className="meta" style={{ margin: 0 }}>
        Answered by the Customer Service Officer, approved by your team.
      </p>
      {conversation.length === 0 ? (
        <div className="panel">
          <EmptyState
            icon={<MessageCircle size={18} strokeWidth={1.8} aria-hidden />}
            title="No messages yet"
          >
            Messages from this customer’s WhatsApp numbers appear here.
          </EmptyState>
        </div>
      ) : (
        <div className="cu-chat">
          {conversation.map((m) => (
            <article
              key={m.id}
              className={m.direction === 'inbound' ? 'cu-msg' : 'cu-msg ours'}
              aria-label={m.direction === 'inbound' ? 'From the customer' : 'From us'}
            >
              <span className="meta num">
                {m.direction === 'inbound' ? 'Customer' : 'Sent by us'} · {when(m.at)}
                {m.state === 'needs_review' || m.state === 'handed_over' ? ' · handed to a person' : ''}
              </span>
              <p dir="auto">{m.text || '(a file)'}</p>
            </article>
          ))}
        </div>
      )}
    </Section>
  );

  const contacts = (
    <Section title="Contacts">
      {detail.contacts.length === 0 ? (
        <p className="meta" style={{ margin: 0 }}>
          No contacts yet. The Operations Coordinator adds them from emails.
        </p>
      ) : (
        <div className="stack" style={{ gap: 12 }}>
          {detail.contacts.map((c) => (
            <div key={c.id} className="stack" style={{ gap: 1 }}>
              <span className="cu-contact">
                {c.name}
                {c.isPrimary ? <span className="meta"> · main contact</span> : null}
              </span>
              <span className="meta">
                {[c.roleTitle, c.email, c.whatsappPhone ? `WhatsApp ${c.whatsappPhone}` : c.phone]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              {c.optedOutAt ? <StatusDot tone="warn">No WhatsApp messages</StatusDot> : null}
            </div>
          ))}
        </div>
      )}
      <KeyValue
        items={[
          { label: 'Preferred language', value: LANGUAGE[org.preferredLanguage] },
          ...(org.emails.length > 0 ? [{ label: 'Emails', value: org.emails.join(', ') }] : []),
          ...(org.phones.length > 0 ? [{ label: 'Phones', value: org.phones.join(', ') }] : []),
        ]}
      />
    </Section>
  );

  const ruleLines: Array<{ key: string; icon: ReactNode; text: ReactNode }> = [
    ...FLAG_RULES.filter((r) => org.flags[r.flag] === true).map((r) => ({
      key: r.flag,
      icon: <Check size={15} strokeWidth={1.9} aria-hidden />,
      text: r.text,
    })),
    ...(detail.marginRules.length > 0
      ? detail.marginRules.map((r) => {
          const t = marginRuleText(r);
          return {
            key: r.id,
            icon: <Coins size={15} strokeWidth={1.8} aria-hidden />,
            text: (
              <>
                Margin rule · {t.appliesTo}: <span className="num">{t.margin}</span>
              </>
            ),
          };
        })
      : [
          {
            key: 'margin',
            icon: <Coins size={15} strokeWidth={1.8} aria-hidden />,
            text: (
              <>
                Margin rule: the company’s default{' '}
                <span className="num">
                  {rules.pricing.defaultMarkupPercent}%, minimum {rules.pricing.minimumMarginPercent}%
                </span>
              </>
            ),
          },
        ]),
    ...detail.memory.map((m) => ({
      key: m.id,
      icon: <Users size={15} strokeWidth={1.8} aria-hidden />,
      text: (
        <>
          {m.title} <span className="c-muted">· {CREW[m.crewRoleKey]?.title ?? 'Crew'}</span>
        </>
      ),
    })),
    ...detail.knowledge.map((k) => ({
      key: k.id,
      icon: <BookOpen size={15} strokeWidth={1.8} aria-hidden />,
      text: (
        <>
          {k.title} <span className="c-muted">· knowledge</span>
        </>
      ),
    })),
  ];
  const customerRules = (
    <Section title="Rules for this customer">
      <ul className="cu-rules">
        {ruleLines.map((r) => (
          <li key={r.key}>
            {r.icon}
            <span>{r.text}</span>
          </li>
        ))}
      </ul>
    </Section>
  );

  const moneySection =
    money?.f !== undefined ? (
      <Section title={`Money on ${money.ref}`}>
        <KeyValue
          className="num"
          items={[
            { label: 'Billed', value: formatMoney(money.f.billedTotalMinor, money.f.currency) },
            { label: 'Costs so far', value: formatMoney(money.f.costTotalMinor, money.f.currency) },
            {
              label: <span className="kv-strong">Margin</span>,
              value: (() => {
                const margin = money.f.billedTotalMinor - money.f.costTotalMinor;
                const percent = grossMarginPercent(money.f.billedTotalMinor, money.f.costTotalMinor);
                return (
                  <span className={margin >= 0 ? 'c-ok' : 'c-crit'} style={{ fontWeight: 600 }}>
                    {formatMoney(margin, money.f.currency)}
                    {percent !== null ? ` · ${percent.toFixed(1)}%` : ''}
                  </span>
                );
              })(),
            },
          ]}
        />
      </Section>
    ) : null;

  const allLink = (t: Tab, label: string) => (
    <a href={href(t)} className="lnk">
      {label}
    </a>
  );
  const mainColumn = (phone: boolean) => {
    switch (tab) {
      case 'shipments':
        return <Section title="Shipments moving">{shipmentList(null, phone)}</Section>;
      case 'quotes':
        return (
          <Section title="Quotes">
            {quoteList(phone)}
            {quotes.total > quoteRows.length ? (
              <a href={`/app/quotes?view=all&customer=${org.id}`} className="lnk">
                All {formatNumber(quotes.total)} quotes on Quotes
              </a>
            ) : null}
          </Section>
        );
      case 'invoices':
        return <Section title="Unpaid invoices">{invoiceList(phone)}</Section>;
      default:
        return (
          <>
            <Section
              title="Shipments"
              action={shipments.total > OVERVIEW_ROWS ? allLink('shipments', 'All shipments') : undefined}
            >
              {shipmentList(OVERVIEW_ROWS, phone)}
            </Section>
            <Section
              title="Recent quotes"
              action={quotes.total > OVERVIEW_ROWS ? allLink('quotes', 'All quotes') : undefined}
            >
              {quoteList(phone)}
            </Section>
            {whatsapp}
          </>
        );
    }
  };
  const aside = (
    <>
      {contacts}
      {customerRules}
      {moneySection}
    </>
  );

  return (
    <AppScreen
      active="customers"
      mainClassName="tight"
      desktop={
        <>
          {header}
          {facts}
          {suggestion}
          {tabs}
          <div className="detail-cols">
            <div className="detail-main">{mainColumn(false)}</div>
            <aside className="detail-aside" aria-label="About this customer">
              {aside}
            </aside>
          </div>
        </>
      }
      mobile={{
        title: name,
        subtitle: 'Customer',
        back: { href: '/app/customers', label: 'Customers' },
        body: (
          <>
            {header}
            {facts}
            {suggestion}
            {tabs}
            {mainColumn(true)}
            {tab === 'overview' ? aside : null}
          </>
        ),
      }}
    />
  );
}
