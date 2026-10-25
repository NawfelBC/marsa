import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { InvoicesPage, type InvoicesQuery } from '../_components/page-body';

export const metadata: Metadata = { title: 'Supplier invoice' };

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<InvoicesQuery>;
}) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  return <InvoicesPage selectedId={id} query={await searchParams} />;
}
