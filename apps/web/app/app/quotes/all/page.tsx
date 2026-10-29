import { redirect } from 'next/navigation';
import { parseQuoteQuery, quotesHref, viewOfStatusFilter } from '../_lib/list-query';

// The list of every quote is the Quotes page itself (design/screens/Quotes); links to `/app/quotes/all`
// (shared views, the search's "View all") land on its matching view with the same search.

export default async function AllQuotesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const filter = typeof params.filter === 'string' ? params.filter : undefined;
  redirect(quotesHref(parseQuoteQuery(params), { view: viewOfStatusFilter(filter) }));
}
