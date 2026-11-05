import { advisoryImpact, advisoryOf } from '@marsa/crew';
import type { AdvisoryItem, Impact } from '@marsa/core/advisories';
import { formatMoney } from '@marsa/core/format';
import { FREIGHT_TERMS } from '@marsa/core/freight';
import { locodeName } from '@marsa/core/locodes';
import { longDate } from '@marsa/core/metrics';
import { advisoriesRepo, filesRepo, inboxRepo, quotesRepo, tenantsRepo } from '@marsa/db';
import { Breadcrumbs, DataTable, MobileList, MobileListItem, Section, StatusDot, Term } from '@marsa/ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireAppUser } from '@/lib/session';
import { businessNow } from '@/lib/server';
import { AppScreen } from '../../_shell/screen';
import { DraftNoticesButton, ReadAgainButton } from '../forms';

export const metadata: Metadata = { title: 'Carrier advisory' };

// One carrier advisory (M16, B264): what it changes, each change with the carrier's own line, and what it
// touches today. The notices to customers and the revised quotes are drafted once, for approval.

const CHANGE_WORD: Record<AdvisoryItem['change'], string> = {
  surcharge: 'Surcharge',
  port_change: 'Port change',
  booking_suspension: 'Bookings suspended',
  free_time_change: 'Free time',
  schedule_change: 'Schedule',
  other: 'Other change',
};

const BASIS_WORDS: Record<AdvisoryItem['basis'], string> = {
  per_container: 'per container',
  per_20: "per 20'",
  per_40: "per 40'",
  per_teu: 'per TEU',
  per_bl: 'per B/L',
  per_shipment: 'per shipment',
  unknown: '',
};

const regions = new Intl.DisplayNames(['en'], { type: 'region' });
const placeName = (code: string) =>
  code.length === 2 ? (regions.of(code) ?? code) : (locodeName(code) ?? code);

const isoDay = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${iso}T00:00:00Z`));

function amountOf(i: AdvisoryItem): string {
  if (i.amountMinor !== null && i.currency)
    return `${formatMoney(i.amountMinor, i.currency)}${i.basis !== 'unknown' ? ` ${BASIS_WORDS[i.basis]}` : ''}`;
  return i.change === 'surcharge' ? 'Amount not stated' : '—';
}

function whereOf(i: AdvisoryItem): string {
  const places = i.ports.map(placeName);
  if (i.unplaced?.length) places.push(...i.unplaced.map((p) => `${p} (not placed)`));
  return places.length ? places.join(', ') : 'All ports';
}

const SUBJECT_WORD: Record<Impact['subjectType'], string> = {
  quote: 'Open quote',
  shipment: 'Shipment',
  offer: 'Supplier offer',
};

export default async function AdvisoryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { scope, user } = await requireAppUser(`/app/advisories/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const row = await advisoriesRepo.getAdvisory(scope, id);
  if (!row) notFound();
  const tenant = await tenantsRepo.getTenant(scope);
  const rules = await tenantsRepo.getRules(scope);
  const now = await businessNow(scope);
  const actingAs = user.operator ? user.name : null;
  const advisory = advisoryOf(row);
  const impact =
    row.status === 'read'
      ? await advisoryImpact({ scope, rules, now, timeZone: tenant.timezone }, row.id)
      : null;
  const message = row.messageId ? await inboxRepo.getForProcessing(scope, row.messageId) : null;
  const file = row.fileId ? await filesRepo.getFile(scope, row.fileId) : null;
  const source = message
    ? `Email from ${message.fromName ?? message.fromAddress ?? 'the carrier'}`
    : file
      ? `PDF: ${file.filename}`
      : row.source === 'seed'
        ? 'Email from the carrier'
        : 'Pasted text';
  const title = row.title ?? (row.status === 'reading' ? 'Being read' : 'Carrier advisory');
  const dates = [
    row.advisoryDate
      ? `Issued ${isoDay(row.advisoryDate)}`
      : `Added ${longDate(row.createdAt, tenant.timezone)}`,
    row.effectiveDate ? `applies from ${isoDay(row.effectiveDate)}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const impacts = impact?.impacts ?? [];
  // The revised quote drafted for a sent one, so the row leads to the price with the surcharge in it.
  const revisions = await quotesRepo.latestRevisionsOf(
    scope,
    impacts.filter((i) => i.subjectType === 'quote').map((i) => i.subjectId),
  );
  const money = (v: number | null) =>
    v === null ? 'Not known' : v === 0 ? '—' : formatMoney(v, impact?.currency ?? tenant.currency);
  const linkOf = (i: Impact) =>
    i.subjectType === 'quote'
      ? `/app/quotes/${i.subjectId}`
      : i.subjectType === 'shipment'
        ? `/app/shipments/${i.label}`
        : null;

  const state =
    row.status === 'reading' ? (
      <p className="meta" style={{ margin: 0 }}>
        <StatusDot tone="info">The Shipment Controller is reading it. Refresh in a moment.</StatusDot>
      </p>
    ) : row.status === 'failed' ? (
      <div className="stack" style={{ gap: 8 }}>
        <p className="meta" style={{ margin: 0 }}>
          <StatusDot tone="warn">It could not be read{row.error ? `: ${row.error}` : ''}.</StatusDot>
        </p>
        <ReadAgainButton advisoryId={row.id} actingAs={actingAs} />
      </div>
    ) : row.status === 'not_advisory' ? (
      <div className="stack" style={{ gap: 8 }}>
        <p className="meta" style={{ margin: 0 }}>
          This does not announce a change to surcharges, ports, bookings, free time or schedules: nothing to
          watch.
        </p>
        <ReadAgainButton advisoryId={row.id} actingAs={actingAs} />
      </div>
    ) : null;

  const actions =
    row.status !== 'read' ? null : row.draftedAt ? (
      <p className="meta" style={{ margin: 0 }}>
        Notices to the customers and revised quotes were drafted on {longDate(row.draftedAt, tenant.timezone)}
        . They wait in{' '}
        <a href="/app/approvals" className="lnk">
          Approvals
        </a>
        : nothing goes out until someone approves.
      </p>
    ) : impacts.some((i) => i.customerId) ? (
      <div className="stack" style={{ gap: 8 }}>
        <p className="meta" style={{ margin: 0 }}>
          The Shipment Controller drafts a notice to each customer affected and, for an open quote, a revised
          quote with the carrier’s surcharge <Term tip={FREIGHT_TERMS.passThrough}>passed on at cost</Term>.
          Both wait for approval.
        </p>
        <DraftNoticesButton advisoryId={row.id} actingAs={actingAs} />
      </div>
    ) : null;

  const impactRows = impacts.map((i) => ({
    key: `${i.subjectType}:${i.subjectId}`,
    kind: SUBJECT_WORD[i.subjectType],
    label: i.label,
    href: linkOf(i),
    revision: i.subjectType === 'quote' ? (revisions.get(i.subjectId) ?? null) : null,
    customer: i.customerName ?? '—',
    why: i.reasons.join('; '),
    impact: money(i.impactMinor),
  }));

  const items = advisory.items.map((i, n) => ({
    key: String(n),
    change: CHANGE_WORD[i.change],
    title: i.title,
    amount: amountOf(i),
    where: whereOf(i),
    from: i.effectiveDate ? isoDay(i.effectiveDate) : row.effectiveDate ? isoDay(row.effectiveDate) : '—',
    cargo: i.cargo.length
      ? i.cargo.map((c) => (c === 'dg' ? 'DG' : c === 'oog' ? 'Out of gauge' : c)).join(', ')
      : 'All cargo',
    source: i.source,
  }));

  const noneAffected = (
    <p className="meta" style={{ margin: 0 }}>
      None of your open quotes, active shipments or open supplier offers is on this carrier and these ports.
    </p>
  );
  // "1 open quote, 1 shipment affected": the carrier is in the line above.
  const counted = impact?.headline.replace(/^.* update: /, '') ?? 'What it affects';
  const affectedTitle = counted.charAt(0).toUpperCase() + counted.slice(1);

  return (
    <AppScreen
      active="shipments"
      mobile={{
        title: row.carrierName ?? 'Advisory',
        back: { href: '/app/advisories', label: 'Advisories' },
        body: (
          <div className="stack" style={{ gap: 14 }}>
            <div>
              <h1 className="h2" style={{ margin: 0 }}>
                {title}
              </h1>
              <p className="meta" style={{ margin: '4px 0 0' }}>
                {[row.carrierName, dates, source].filter(Boolean).join(' · ')}
              </p>
            </div>
            {state}
            {row.status === 'read' ? (
              <Section title={affectedTitle}>
                {impactRows.length === 0 ? (
                  noneAffected
                ) : (
                  <MobileList>
                    {impactRows.map((r) => (
                      <MobileListItem
                        key={r.key}
                        {...(r.href ? { href: r.href } : {})}
                        title={`${r.kind} ${r.label}`}
                        meta={[
                          r.revision ? `revised as ${r.revision.number}` : null,
                          r.customer !== '—' ? r.customer : null,
                          r.why,
                          r.impact !== '—' ? r.impact : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      />
                    ))}
                  </MobileList>
                )}
              </Section>
            ) : null}
            {actions}
            {items.length ? (
              <Section title="What it changes" count={items.length}>
                <MobileList>
                  {items.map((i) => (
                    <MobileListItem
                      key={i.key}
                      title={`${i.change}: ${i.title}`}
                      meta={`${i.amount} · ${i.where} · from ${i.from}${i.source ? ` · “${i.source}”` : ''}`}
                    />
                  ))}
                </MobileList>
              </Section>
            ) : null}
          </div>
        ),
      }}
      desktop={
        <div className="stack" style={{ gap: 16 }}>
          <header className="stack" style={{ gap: 10 }}>
            <Breadcrumbs
              items={[
                { label: 'Carrier advisories', href: '/app/advisories' },
                { label: row.carrierName ?? 'Advisory' },
              ]}
            />
            <div className="detail-head">
              <div className="stack" style={{ gap: 6, minWidth: 0 }}>
                <h1 className="h1 detail-title">{title}</h1>
                <span className="meta">{[row.carrierName, dates, source].filter(Boolean).join(' · ')}</span>
              </div>
            </div>
          </header>
          {state}
          {row.status === 'read' ? (
            <Section title={affectedTitle}>
              {impactRows.length === 0 ? (
                noneAffected
              ) : (
                <div className="panel">
                  <DataTable
                    caption="What it affects"
                    density="compact"
                    rows={impactRows}
                    rowKey={(r) => r.key}
                    columns={[
                      { key: 'kind', header: 'What', muted: true, render: (r) => r.kind },
                      {
                        key: 'label',
                        header: 'Reference',
                        strong: true,
                        render: (r) => (
                          <>
                            {r.href ? (
                              <a href={r.href} className="lnk mono">
                                {r.label}
                              </a>
                            ) : (
                              <span className="mono">{r.label}</span>
                            )}
                            {r.revision ? (
                              <>
                                {' '}
                                <span className="meta" aria-hidden>
                                  →
                                </span>
                                <span className="sr-only">revised as</span>{' '}
                                <a href={`/app/quotes/${r.revision.id}`} className="lnk mono">
                                  {r.revision.number}
                                </a>
                              </>
                            ) : null}
                          </>
                        ),
                      },
                      { key: 'customer', header: 'Customer', render: (r) => r.customer },
                      {
                        key: 'why',
                        header: 'Why',
                        wrap: true,
                        render: (r) => r.why,
                      },
                      {
                        key: 'impact',
                        header: `Impact (${tenant.currency})`,
                        align: 'right',
                        render: (r) => r.impact,
                      },
                    ]}
                  />
                </div>
              )}
            </Section>
          ) : null}
          {actions}
          {items.length ? (
            <Section title="What it changes" count={items.length}>
              <div className="panel">
                <DataTable
                  caption="What it changes"
                  density="compact"
                  rows={items}
                  rowKey={(r) => r.key}
                  columns={[
                    { key: 'change', header: 'Change', muted: true, render: (r) => r.change },
                    { key: 'title', header: 'What', strong: true, wrap: true, render: (r) => r.title },
                    { key: 'amount', header: 'Amount', render: (r) => r.amount },
                    { key: 'where', header: 'Where', render: (r) => r.where },
                    ...(items.some((i) => i.cargo !== 'All cargo')
                      ? [
                          {
                            key: 'cargo',
                            header: 'Cargo',
                            muted: true,
                            render: (r: (typeof items)[number]) => r.cargo,
                          },
                        ]
                      : []),
                    { key: 'from', header: 'From', render: (r) => r.from },
                    {
                      key: 'source',
                      header: 'The carrier’s words',
                      wrap: true,
                      muted: true,
                      render: (r) => (r.source ? `“${r.source}”` : '—'),
                    },
                  ]}
                />
              </div>
            </Section>
          ) : null}
        </div>
      }
    />
  );
}
