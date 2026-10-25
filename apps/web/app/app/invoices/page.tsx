import type { Metadata } from 'next';
import { InvoicesPage, type InvoicesQuery } from './_components/page-body';

export const metadata: Metadata = { title: 'Supplier invoices' };

export default async function Page({ searchParams }: { searchParams: Promise<InvoicesQuery> }) {
  return <InvoicesPage selectedId={null} query={await searchParams} />;
}
