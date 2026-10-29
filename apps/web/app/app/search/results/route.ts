import { NextResponse } from 'next/server';
import { requireAppUser } from '@/lib/session';
import { runSearch } from '../_lib/run';

// The Ctrl K palette's results as JSON: the company's own records only, five per kind.

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get('q') ?? '';
  const { scope } = await requireAppUser('/app');
  return NextResponse.json(
    { q, items: await runSearch(scope, q) },
    { headers: { 'cache-control': 'no-store' } },
  );
}
