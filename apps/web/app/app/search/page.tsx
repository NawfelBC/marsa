import { formatNumber } from '@marsa/core/format';
import { SearchField } from '@marsa/ui';
import type { Metadata } from 'next';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../_shell/screen';
import { SearchResults } from './_components/results';
import { runSearch } from './_lib/run';

export const metadata: Metadata = { title: 'Search' };

const PLACEHOLDER = 'Shipment, container, B/L, quote, invoice, company, email';

/**
 * /app/search?q= (02 §2.3, design/screens/SearchPalette rows and PhoneSearch): every kind of record,
 * grouped; works without JavaScript. On the phone it is the search screen (the palette is desktop's).
 */
export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const q = ((await searchParams).q ?? '').trim();
  const { scope, user } = await requireAppUser('/app/search');
  const items = await runSearch(scope, q, 20);
  const recentScope = `${user.id}:${scope.tenantId}`;
  const total = items.length;

  const field = (phone: boolean) => (
    <SearchField
      label="Search"
      name="q"
      size={phone ? 'lg' : 'md'}
      defaultValue={q}
      placeholder={phone ? 'Shipments, quotes, invoices, customers' : PLACEHOLDER}
      autoFocus={!q}
      autoComplete="off"
      spellCheck={false}
      enterKeyHint="search"
    />
  );

  const desktop = (
    <div className="srch-page">
      <header className="stack" style={{ gap: 2 }}>
        <h1 className="h1 sm">{q ? `Results for “${q}”` : 'Search'}</h1>
        <span className="meta">
          {q.length >= 2 ? (
            <>
              <span className="num">{formatNumber(total)}</span> {total === 1 ? 'record' : 'records'} · shipments,
              B/L and container numbers, quotes, invoices, companies and emails
            </>
          ) : (
            'Shipments, B/L and container numbers, quotes, invoices, companies and emails'
          )}
        </span>
      </header>
      <form action="/app/search" role="search" aria-label="Search records" className="srch-form">
        {field(false)}
      </form>
      <SearchResults items={items} q={q} scope={recentScope} phone={false} />
    </div>
  );

  return (
    <AppScreen
      active={null}
      desktop={desktop}
      mobile={{
        title: 'Search',
        back: { href: '/app', label: 'Cancel' },
        topBar: (
          <header className="mob-top srch-top">
            <form action="/app/search" role="search" aria-label="Search records" className="srch-form">
              {field(true)}
            </form>
            <a href="/app" className="srch-cancel">
              Cancel
            </a>
          </header>
        ),
        body: (
          <>
            <h1 className="sr-only">{q ? `Results for “${q}”` : 'Search'}</h1>
            <SearchResults items={items} q={q} scope={recentScope} phone />
          </>
        ),
      }}
    />
  );
}
