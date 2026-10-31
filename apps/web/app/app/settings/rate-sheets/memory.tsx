import type { ObservationSourceKind } from '@marsa/core/enums';
import { observationPrice, shortDay } from '@marsa/core/rate-memory';
import { aiThresholds } from '@marsa/core/thresholds';
import { rateMemoryRepo, type TenantDb } from '@marsa/db';
import { Button, EmptyState } from '@marsa/ui';
import { History } from 'lucide-react';
import { MemoryList, RateMemorySettings, type MemoryRow } from './memory-list';

// Rates › Rate memory (M14, 02 §3.6b; no mockup: the Rates table's structure in the kit, B208). Search by
// place, mode, partner or customer; each row opens the email it came from with the evidence highlighted.

const MODE: Record<string, string> = { air: 'Air', sea_fcl: 'Sea FCL', sea_lcl: 'Sea LCL', road: 'Road' };
const SOURCE: Record<ObservationSourceKind, string> = {
  sent_quote_email: 'Sent quote',
  sent_quote_attachment: 'Sent quote · file',
  partner_reply: 'Partner reply',
  carrier_offer: 'Offer',
  rate_sheet_attachment: 'Rate sheet',
};
const PAGE = 50;

export async function RateMemoryTab({
  scope,
  timeZone,
  today,
  aiConfig,
  search,
  page,
  canEdit,
  actingAs,
  settings,
}: {
  settings: { enabled: boolean; backfillDays: number; maxAgeDays: number };
  scope: TenantDb;
  timeZone: string;
  today: string;
  aiConfig: Record<string, unknown>;
  search: string;
  page: number;
  canEdit: boolean;
  actingAs: string | null;
}) {
  const accepted = aiThresholds(aiConfig.thresholds).accepted;
  const [{ rows, total }, stats] = await Promise.all([
    rateMemoryRepo.listObservations(scope, { search, timeZone, limit: PAGE, offset: (page - 1) * PAGE }),
    rateMemoryRepo.memoryStats(scope),
  ]);
  const view: MemoryRow[] = rows.map((o) => ({
    id: o.id,
    lane: `${o.originText} → ${o.destinationText}`,
    laneCodes: `${o.originCode ?? '—'} → ${o.destinationCode ?? '—'}`,
    mode: [MODE[o.mode] ?? o.mode, o.equipment].filter(Boolean).join(' · '),
    price: observationPrice(o),
    kind: o.kind === 'sold' ? 'Sold' : 'Bought',
    party: o.organizationName ?? o.carrierName ?? '—',
    date: shortDay(o.observedOn),
    validity: o.validTo
      ? `${o.validTo < today ? 'Expired' : 'Valid to'} ${shortDay(o.validTo)}`
      : 'No validity given',
    sourceHref: `/app/inbox/${o.sourceMessageId}?evidence=${o.id}`,
    sourceLabel: SOURCE[o.sourceKind],
    status: o.status,
    low: o.confidence < accepted,
  }));
  const pages = Math.max(1, Math.ceil(total / PAGE));
  return (
    <section className="rm" aria-label="Rate memory">
      <p className="meta">
        {stats.observed} rates observed · {stats.confirmed} confirmed
        {stats.lastImportAt
          ? ` · last import ${shortDay(stats.lastImportAt.toISOString().slice(0, 10))}`
          : ''}
        . Prices read from past emails: a quote priced from one says so, and is sent only after you confirm
        the rate.
      </p>
      <form method="get" className="rm-search" role="search">
        <input type="hidden" name="tab" value="memory" />
        <label className="sr-only" htmlFor="rm-q">
          Search rate memory
        </label>
        <input
          id="rm-q"
          className="inp"
          type="search"
          name="q"
          defaultValue={search}
          placeholder="Origin, destination, mode, partner or customer"
        />
        <Button type="submit" variant="secondary" size="sm">
          Search
        </Button>
      </form>
      {stats.observed === 0 ? (
        <EmptyState
          icon={<History size={18} aria-hidden="true" />}
          title="No rate memory yet"
          action={
            <Button href="/app/settings/connections#import" size="sm">
              Import past emails
            </Button>
          }
        >
          Import your past emails in Settings › Connections. Marsa reads the quotes you sent and the rates
          partners and carriers sent you, and keeps each price here with the email it came from. Nothing is
          sent and no price is used until you confirm it.
        </EmptyState>
      ) : view.length === 0 ? (
        <p className="meta">Nothing matches “{search}”.</p>
      ) : (
        <>
          <MemoryList rows={view} canEdit={canEdit} actingAs={actingAs} />
          {pages > 1 ? (
            <nav className="rm-pages meta" aria-label="Pages">
              {page > 1 ? (
                <a className="lnk" href={`?tab=memory&q=${encodeURIComponent(search)}&page=${page - 1}`}>
                  Previous
                </a>
              ) : null}
              <span>
                Page {page} of {pages} · {total} rates
              </span>
              {page < pages ? (
                <a className="lnk" href={`?tab=memory&q=${encodeURIComponent(search)}&page=${page + 1}`}>
                  Next
                </a>
              ) : null}
            </nav>
          ) : null}
        </>
      )}
      <RateMemorySettings values={settings} canEdit={canEdit} actingAs={actingAs} />
    </section>
  );
}
