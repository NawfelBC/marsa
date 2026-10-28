import { CREW } from '@marsa/core/crew';
import { formatMoney, formatNumber } from '@marsa/core/format';
import { clockTime, shortDate } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import { canRecordQuoteOutcome } from '@marsa/core/roles';
import { STAGE_LABELS } from '@marsa/core/shipments';
import { localDateString } from '@marsa/core/time';
import type { ShipmentStage } from '@marsa/core/enums';
import { customersRepo, tenantsRepo } from '@marsa/db';
import { Card, Chip, EmptyState, Field, FieldGrid, Stack } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../../_shell/screen';
import { balanceText, marginRuleText, QUOTE_STATUS } from '../_lib/view';
import { CustomerForm } from '../forms';

export const metadata: Metadata = { title: 'Customer' };

// One customer (02 §2.13): contacts, shipments moving, quotes and win rate, what they owe, their
// margin rules, what the crew has learnt about them, and the WhatsApp conversation (02 §3.9).

const LANGUAGE = { en: 'English', ar: 'Arabic' } as const;

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { scope, user } = await requireAppUser(`/app/customers/${id}`);
  const [tenant, now] = await Promise.all([tenantsRepo.getTenant(scope), businessNow(scope)]);
  const tz = tenant.timezone;
  const today = localDateString(now, tz);
  const [detail, conversation] = await Promise.all([
    customersRepo.customerDetail(scope, id, today),
    customersRepo.customerConversation(scope, id),
  ]);
  if (!detail) notFound();
  const { org } = detail;
  const name = displayOrganizationName(org.name);
  const when = (d: Date | null) => (d ? `${shortDate(d, tz)}, ${clockTime(d, tz)}` : '—');
  const open = balanceText(detail.balances, 'openMinor');
  const overdue = balanceText(detail.balances, 'overdueMinor');
  const actingAs = user.operator ? user.name : null;

  const shipmentsCard = (
    <Card as="section" aria-label="Shipments moving" className="m-stack" style={{ gap: 12 }}>
      <h2 className="m-h3">Shipments moving</h2>
      {detail.activeShipments.length === 0 ? (
        <EmptyState>Nothing moving right now.</EmptyState>
      ) : (
        <div className="m-stack" style={{ gap: 8 }}>
          {detail.activeShipments.map((sh) => (
            <a key={sh.id} className="m-inset qp-card" href={`/app/shipments/${sh.ref}`}>
              <span className="m-cluster" style={{ gap: 8, justifyContent: 'space-between' }}>
                <span className="m-mono qp-name">{sh.ref}</span>
                <Chip tone="muted">{STAGE_LABELS[sh.stage as ShipmentStage] ?? sh.stage}</Chip>
              </span>
              <span className="qp-line">
                {[sh.originName, sh.destinationName].filter(Boolean).join(' → ') || '—'}
                {sh.eta ? ` · ETA ${shortDate(sh.eta, tz)}` : ''}
              </span>
            </a>
          ))}
        </div>
      )}
    </Card>
  );

  const quotesCard = (
    <Card as="section" aria-label="Quotes" className="m-stack" style={{ gap: 12 }}>
      <div className="m-head">
        <h2 className="m-h3">Quotes</h2>
        <span className="m-desc">
          {detail.winRate === null
            ? 'None decided yet'
            : `${detail.winRate}% won of ${formatNumber(detail.decidedQuotes)} decided`}
        </span>
      </div>
      {detail.quotes.length === 0 ? (
        <EmptyState>No quotes yet.</EmptyState>
      ) : (
        <div className="m-stack" style={{ gap: 8 }}>
          {detail.quotes.map((q) => {
            const status = QUOTE_STATUS[q.status] ?? { label: q.status, tone: 'muted' as const };
            // The lane and the price that counts: the option taken, else the recommended, else the first.
            const opts = (q.options ?? []) as Array<{
              totalMinor?: unknown;
              currency?: unknown;
              recommended?: unknown;
            }>;
            const shown =
              (q.selectedOptionIndex !== null ? opts[q.selectedOptionIndex] : undefined) ??
              opts.find((o) => o.recommended === true) ??
              opts[0];
            const price =
              shown && typeof shown.totalMinor === 'number'
                ? formatMoney(
                    shown.totalMinor,
                    typeof shown.currency === 'string' ? shown.currency : tenant.currency,
                  )
                : null;
            const lane = q.originCode && q.destinationCode ? `${q.originCode} → ${q.destinationCode}` : null;
            return (
              <a key={q.id} className="m-inset qp-card" href={`/app/quotes/${q.id}`}>
                <span className="m-cluster" style={{ gap: 8, justifyContent: 'space-between' }}>
                  <span className="m-mono qp-name">{q.number}</span>
                  <Chip tone={status.tone}>{status.label}</Chip>
                </span>
                <span className="qp-line">
                  {[lane, price, shortDate(q.createdAt, tz)].filter(Boolean).join(' · ')}
                  {q.outcomeReason ? ` · ${q.outcomeReason.replace(/_/g, ' ')}` : ''}
                </span>
              </a>
            );
          })}
        </div>
      )}
    </Card>
  );

  const conversationCard = (
    <Card as="section" aria-label="WhatsApp" className="m-stack" style={{ gap: 12 }}>
      <div className="m-head">
        <h2 className="m-h3">WhatsApp</h2>
        <span className="m-desc">Answered by the Customer Service Officer, approved by your team</span>
      </div>
      {conversation.length === 0 ? (
        <EmptyState>No WhatsApp messages with this customer yet.</EmptyState>
      ) : (
        <div className="m-stack" style={{ gap: 8 }}>
          {conversation.map((m) => (
            <article
              key={m.id}
              className="m-inset"
              style={{ padding: 12, marginInlineStart: m.direction === 'inbound' ? 0 : 32 }}
              aria-label={m.direction === 'inbound' ? 'From the customer' : 'From us'}
            >
              <span className="m-meta">
                {m.direction === 'inbound' ? 'Customer' : 'Sent by us'} · {when(m.at)}
                {m.state === 'needs_review' || m.state === 'handed_over' ? ' · handed to a person' : ''}
              </span>
              <p className="qp-line" style={{ margin: '4px 0 0', whiteSpace: 'pre-wrap' }} dir="auto">
                {m.text || '(a file)'}
              </p>
            </article>
          ))}
        </div>
      )}
    </Card>
  );

  const balanceCard = (
    <Card as="section" aria-label="Balance" className="m-stack" style={{ gap: 12 }}>
      <h2 className="m-h3">Balance</h2>
      <FieldGrid>
        <Field label="Open" value={open ?? 'Nothing owed'} />
        <Field label="Overdue" value={overdue ?? 'None'} tone={overdue ? 'warn' : 'default'} />
      </FieldGrid>
      {detail.unpaidInvoices.map((i) => (
        <div key={i.id} className="m-stack" style={{ gap: 2 }}>
          <span className="m-cluster" style={{ justifyContent: 'space-between', gap: 8 }}>
            <span className="m-mono" style={{ fontSize: 13 }}>
              {i.number}
            </span>
            <span className="m-num" style={{ fontSize: 13, fontWeight: 700 }}>
              {formatMoney(i.balanceMinor, i.currency)}
            </span>
          </span>
          <span className="m-cluster" style={{ justifyContent: 'space-between', gap: 8 }}>
            <span className="m-desc">due {shortDate(new Date(`${i.dueDate}T12:00:00Z`), tz)}</span>
            {i.overdue ? <Chip tone="warn">Overdue</Chip> : null}
          </span>
        </div>
      ))}
    </Card>
  );

  const contactsCard = (
    <Card as="section" aria-label="Contacts" className="m-stack" style={{ gap: 10 }}>
      <h2 className="m-h3">Contacts</h2>
      {detail.contacts.length === 0 ? (
        <EmptyState>No contacts yet. The Operations Coordinator adds them from emails.</EmptyState>
      ) : (
        detail.contacts.map((c) => (
          <div key={c.id} className="m-stack" style={{ gap: 2 }}>
            <span className="m-cluster" style={{ gap: 8 }}>
              <strong style={{ fontSize: 14 }}>{c.name}</strong>
              {c.isPrimary ? <Chip tone="muted">Main contact</Chip> : null}
              {c.optedOutAt ? <Chip tone="warn">No WhatsApp messages</Chip> : null}
            </span>
            <span className="m-desc">
              {[c.roleTitle, c.email, c.whatsappPhone ? `WhatsApp ${c.whatsappPhone}` : c.phone]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </div>
        ))
      )}
    </Card>
  );

  const knowsCard = (
    <Card as="section" aria-label="What the crew knows" className="m-stack" style={{ gap: 10 }}>
      <h2 className="m-h3">What the crew knows</h2>
      {detail.marginRules.map((r) => {
        const t = marginRuleText(r);
        return (
          <div key={r.id} className="m-cluster" style={{ justifyContent: 'space-between', gap: 8 }}>
            <span className="m-desc">Margin · {t.appliesTo}</span>
            <span className="m-num" style={{ fontSize: 13, fontWeight: 700 }}>
              {t.margin}
            </span>
          </div>
        );
      })}
      {detail.memory.map((m) => (
        <div key={m.id} className="m-stack" style={{ gap: 2 }}>
          <span style={{ fontSize: 13.5, fontWeight: 600 }}>{m.title}</span>
          <span className="m-desc">{CREW[m.crewRoleKey]?.title ?? 'Crew'} rule</span>
        </div>
      ))}
      {detail.knowledge.map((k) => (
        <div key={k.id} className="m-stack" style={{ gap: 2 }}>
          <span style={{ fontSize: 13.5, fontWeight: 600 }}>{k.title}</span>
          <span className="m-desc">Knowledge source</span>
        </div>
      ))}
      {detail.marginRules.length + detail.memory.length + detail.knowledge.length === 0 ? (
        <EmptyState>Nothing specific yet: the company-wide rules apply.</EmptyState>
      ) : null}
    </Card>
  );

  const detailsCard = (
    <Card as="section" aria-label="Details" className="m-stack" style={{ gap: 12 }}>
      <h2 className="m-h3">Details</h2>
      {canRecordQuoteOutcome(user) ? (
        <CustomerForm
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
      ) : (
        <FieldGrid>
          <Field label="Emails" value={org.emails.join(', ') || '—'} />
          <Field label="Phones" value={org.phones.join(', ') || '—'} />
          <Field label="Language" value={LANGUAGE[org.preferredLanguage]} />
          <Field
            label="Payment terms"
            value={org.paymentTermsDays === null ? '—' : `${org.paymentTermsDays} days`}
          />
        </FieldGrid>
      )}
    </Card>
  );

  return (
    <AppScreen
      active={null}
      mobile={{ title: name, subtitle: 'Customer', back: { href: '/app/customers', label: 'Customers' } }}
      shared={
        <>
          <div className="m-head" style={{ alignItems: 'flex-end' }}>
            <Stack gap={6}>
              <nav className="m-crumbs" aria-label="Breadcrumb">
                <a href="/app/customers">Customers</a>
                <span aria-hidden="true">/</span>
                <span>{name}</span>
              </nav>
              <h1 className="m-h1">{name}</h1>
              <p className="m-sub">
                {[
                  [org.city, org.country].filter(Boolean).join(', '),
                  org.paymentTermsDays === null ? null : `${org.paymentTermsDays}-day terms`,
                  LANGUAGE[org.preferredLanguage],
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </Stack>
            <div className="m-cluster" style={{ gap: 8 }}>
              <Chip tone="muted">{formatNumber(detail.activeShipments.length)} moving</Chip>
              {overdue ? <Chip tone="warn">{overdue} overdue</Chip> : null}
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
            <div className="m-stack" style={{ gap: 16, flex: '2 1 520px', minWidth: 0 }}>
              {shipmentsCard}
              {quotesCard}
              {conversationCard}
            </div>
            <div className="m-stack" style={{ gap: 16, flex: '1 1 300px', minWidth: 0 }}>
              {balanceCard}
              {contactsCard}
              {knowsCard}
              {detailsCard}
            </div>
          </div>
        </>
      }
    />
  );
}
