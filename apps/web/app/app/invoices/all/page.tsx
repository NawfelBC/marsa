import { redirect } from 'next/navigation';
import { invoicesHref, parseInvoiceQuery, viewOfStatus } from '../_lib/list-query';

// The list of every invoice is the Invoices page itself (design/screens/Invoices); links to
// `/app/invoices/all` (shared views, the search's "View all") land on its matching view with the same search.

export default async function AllInvoicesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const status = typeof params.status === 'string' ? params.status : undefined;
  redirect(invoicesHref(parseInvoiceQuery(params), { view: viewOfStatus(status) }));
}
