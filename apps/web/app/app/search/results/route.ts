import { isRoleInPackage } from '@marsa/core/crew';
import { searchRepo, tenantsRepo } from '@marsa/db';
import { NextResponse } from 'next/server';
import { requireAppUser } from '@/lib/session';
import { searchItems } from '../_lib/items';

// The Ctrl K palette's results as JSON: the company's own records only, five per kind.

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get('q') ?? '';
  const { scope } = await requireAppUser('/app');
  const [tenant, results] = await Promise.all([tenantsRepo.getTenant(scope), searchRepo.search(scope, q)]);
  return NextResponse.json(
    { q, items: searchItems(results, { quotes: isRoleInPackage('pricing_officer', tenant.package) }) },
    { headers: { 'cache-control': 'no-store' } },
  );
}
