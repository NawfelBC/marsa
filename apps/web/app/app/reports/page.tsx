import type { Metadata } from 'next';
import { ReportPage } from './_components/report-page';

export const metadata: Metadata = { title: 'Reports' };

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string; lang?: string }>;
}) {
  const q = await searchParams;
  return (
    <ReportPage
      period={null}
      kind={q.kind === 'month' ? 'month' : 'week'}
      lang={q.lang === 'ar' ? 'ar' : 'en'}
    />
  );
}
