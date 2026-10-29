'use client';

import { EmptyState, StatusDot } from '@marsa/ui';
import { Box, Building2, Clock, Mail, ReceiptText, Search, Tag, type LucideIcon } from 'lucide-react';
import { useId, useMemo, useSyncExternalStore } from 'react';
import { Highlight } from '../_lib/highlight-text';
import { GROUP_LABEL, type SearchGroup, type SearchItem } from '../_lib/items';
import { readRecent, remember } from '../_lib/recent';

// The /app/search results (design/screens/SearchPalette rows on desktop, PhoneSearch on the phone):
// grouped records with the typed words marked and where each stands; before a search, what this person
// opened lately. Client-side only for the recents, which live in this browser.

const GROUPS: SearchGroup[] = ['shipments', 'quotes', 'invoices', 'organizations', 'messages'];

const GROUP_ICON: Record<SearchGroup, LucideIcon> = {
  shipments: Box,
  quotes: Tag,
  invoices: ReceiptText,
  organizations: Building2,
  messages: Mail,
};

const noSubscription = () => () => {};

function Status({ status }: { status: SearchItem['status'] }) {
  if (!status) return null;
  return status.dot ? (
    <StatusDot tone={status.tone}>{status.label}</StatusDot>
  ) : (
    <span className="meta">{status.label}</span>
  );
}

export function SearchResults({
  items,
  q,
  scope,
  phone,
}: {
  items: SearchItem[];
  q: string;
  /** The person and company the recents belong to. */
  scope: string;
  phone: boolean;
}) {
  const mounted = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
  const recent = useMemo(() => (mounted && !q ? readRecent(scope) : []), [mounted, q, scope]);
  const groups = GROUPS.map((g) => ({ group: g, items: items.filter((i) => i.group === g) })).filter(
    (g) => g.items.length,
  );
  const searched = q.length >= 2;

  const row = (i: SearchItem) => {
    const Icon = GROUP_ICON[i.group];
    const content = phone ? (
      <>
        <span className="ico" aria-hidden="true">
          <Icon size={17} strokeWidth={1.8} />
        </span>
        <span className="srch-main">
          <span className={i.group === 'organizations' || i.group === 'messages' ? 'srch-t' : 'srch-t num'}>
            <Highlight text={i.title} query={q} />
          </span>
          <span className="meta srch-d">
            <Highlight text={i.detail} query={q} />
          </span>
        </span>
        <Status status={i.status} />
      </>
    ) : (
      <>
        <Icon size={15} strokeWidth={1.8} aria-hidden="true" />
        <span className={i.group === 'organizations' || i.group === 'messages' ? 'pal-t' : 'pal-t num'}>
          <Highlight text={i.title} query={q} />
        </span>
        <span className="pal-d">
          <Highlight text={i.detail} query={q} />
        </span>
        <Status status={i.status} />
        {i.href ? null : <span className="meta">No page</span>}
      </>
    );
    const cls = phone ? 'srch-res' : 'pal-r srch-r';
    return i.href ? (
      <a key={`${i.group}:${i.id}`} href={i.href} className={cls} onClick={() => remember(scope, i)}>
        {content}
      </a>
    ) : (
      <div key={`${i.group}:${i.id}`} className={cls}>
        {content}
      </div>
    );
  };

  // The page renders a desktop and a phone copy: each needs its own heading ids.
  const ids = useId().replace(/:/g, '');
  const empty = searched ? (
    <EmptyState icon={<Search size={18} strokeWidth={1.8} aria-hidden />} title={`Nothing found for “${q}”`}>
      Try part of a reference, or a company name.
    </EmptyState>
  ) : (
    <EmptyState icon={<Search size={18} strokeWidth={1.8} aria-hidden />} title="Search everything">
      Type a shipment or container number, a B/L, a quote or invoice number, a company or an email address.
    </EmptyState>
  );

  const recents =
    recent.length === 0 ? null : phone ? (
      <section className="srch-sec" aria-labelledby={`${ids}-recent`}>
        <h2 className="srch-grp" id={`${ids}-recent`}>
          Recent
        </h2>
        <div className="srch-recs">
          {recent.map((i) => {
            const Icon = GROUP_ICON[i.group];
            return (
              <a key={i.href} href={i.href!} className="srch-rec" onClick={() => remember(scope, i)}>
                <Icon size={15} strokeWidth={1.8} aria-hidden="true" />
                <span className={i.group === 'organizations' || i.group === 'messages' ? undefined : 'num'}>
                  {i.title}
                </span>
              </a>
            );
          })}
        </div>
      </section>
    ) : (
      <section className="srch-sec" aria-labelledby={`${ids}-recent`}>
        <h2 className="srch-grp" id={`${ids}-recent`}>
          <Clock size={13} strokeWidth={1.8} aria-hidden="true" /> Recently opened
        </h2>
        <div className="panel srch-list">{recent.map(row)}</div>
      </section>
    );

  return (
    <>
      {groups.length === 0 ? (
        searched || recent.length === 0 ? (
          <div className={phone ? 'group' : 'panel'}>{empty}</div>
        ) : null
      ) : (
        groups.map((g) => (
          <section key={g.group} className="srch-sec" aria-labelledby={`${ids}-${g.group}`}>
            <h2 className="srch-grp" id={`${ids}-${g.group}`}>
              {GROUP_LABEL[g.group]}
            </h2>
            <div className={phone ? 'group' : 'panel srch-list'}>{g.items.map(row)}</div>
          </section>
        ))
      )}
      {searched ? null : recents}
    </>
  );
}
