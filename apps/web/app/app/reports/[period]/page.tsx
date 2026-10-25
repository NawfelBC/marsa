import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ReportPage } from '../_components/report-page';
import { parsePeriod } from '../_lib/view';

export const metadata: Metadata = { title: 'Report' };

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ period: string }>;
  searchParams: Promise<{ lang?: string }>;
}) {
  const period = parsePeriod((await params).period);
  if (!period) notFound();
  const q = await searchParams;
  return <ReportPage period={period} kind={period.kind} lang={q.lang === 'ar' ? 'ar' : 'en'} />;
}
