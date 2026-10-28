import { isRoleInPackage } from '@marsa/core/crew';
import { searchRepo, tenantsRepo } from '@marsa/db';
import { Card, CardHeader, EmptyState, GroupedList, Cell, SearchInput } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../_shell/screen';
import { GROUP_LABEL, searchItems, type SearchGroup, type SearchItem } from './_lib/items';

export const metadata: Metadata = { title: 'Search' };

const GROUPS: SearchGroup[] = ['shipments', 'quotes', 'invoices', 'organizations', 'messages'];

function grouped(items: SearchItem[]) {
  return GROUPS.map((g) => ({ group: g, items: items.filter((i) => i.group === g) })).filter(
    (g) => g.items.length,
  );
}

/** /app/search?q= (02 §2.3): every kind of record, grouped; works without JavaScript. */
export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const q = ((await searchParams).q ?? '').trim();
  const { scope } = await requireAppUser('/app/search');
  const [tenant, results] = await Promise.all([
    tenantsRepo.getTenant(scope),
    searchRepo.search(scope, q, { limit: 20 }),
  ]);
  const groups = grouped(
    searchItems(results, { quotes: isRoleInPackage('pricing_officer', tenant.package) }),
  );
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  const form = (size: 'md' | 'lg') => (
    <form action="/app/search" role="search" aria-label="New search">
      <SearchInput
        label="Search"
        name="q"
        size={size}
        defaultValue={q}
        placeholder="Shipment, container, B/L, quote, invoice, company, email"
        autoFocus={!q}
      />
    </form>
  );
  const empty =
    q.length < 2 ? (
      <EmptyState title="Search everything">
        Type a shipment or container number, a B/L, a quote or invoice number, a company or an email address.
      </EmptyState>
    ) : (
      <EmptyState title={`Nothing found for “${q}”`}>Try part of a reference, or a company name.</EmptyState>
    );
  const row = (i: SearchItem) =>
    i.href ? (
      <a key={i.id} href={i.href} className="m-row" style={{ color: 'var(--text)', textDecoration: 'none' }}>
        <span className="m-row-main">
          <span className="m-title" style={{ fontSize: 14 }}>
            {i.title}
          </span>
          <span className="m-desc">{i.detail}</span>
        </span>
      </a>
    ) : (
      <div key={i.id} className="m-row">
        <span className="m-row-main">
          <span className="m-title" style={{ fontSize: 14 }}>
            {i.title}
          </span>
          <span className="m-desc">{i.detail}</span>
        </span>
      </div>
    );
  return (
    <AppScreen
      active={null}
      desktop={
        <>
          <div className="m-stack" style={{ gap: 6 }}>
            <span className="m-eyebrow">{q ? `${total} results` : 'Search'}</span>
            <h1 className="m-h1">{q ? `Results for “${q}”` : 'Search'}</h1>
          </div>
          <div style={{ maxWidth: 560 }}>{form('md')}</div>
          {groups.length === 0 ? <Card>{empty}</Card> : null}
          {groups.map((g) => (
            <Card
              key={g.group}
              as="section"
              aria-label={GROUP_LABEL[g.group]}
              style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
            >
              <CardHeader title={GROUP_LABEL[g.group]} subtitle={`${g.items.length}`} />
              {g.items.map(row)}
            </Card>
          ))}
        </>
      }
      mobile={{
        title: 'Search',
        back: { href: '/app', label: 'Home' },
        tabBar: true,
        // The search field is right below; the top bar's search button would only repeat it.
        actions: false,
        body: (
          <>
            <h1 className="m-sr">{q ? `Results for “${q}”` : 'Search'}</h1>
            {form('lg')}
            {groups.length === 0 ? empty : null}
            {groups.map((g) => (
              <section key={g.group} className="mm-section" aria-label={GROUP_LABEL[g.group]}>
                <div className="mm-sechead">
                  <h2 className="mm-sectitle">{GROUP_LABEL[g.group]}</h2>
                </div>
                <GroupedList>
                  {g.items.map((i) => (
                    <Cell key={i.id} title={i.title} desc={i.detail} {...(i.href ? { href: i.href } : {})} />
                  ))}
                </GroupedList>
              </section>
            ))}
          </>
        ),
      }}
    />
  );
}
