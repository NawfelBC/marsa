import { pricingRepo } from '@marsa/db';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { csvCell } from '@/lib/csv';
import { withRequestContext } from '@/lib/request-context';
import { getCurrentUser, scopeFor } from '@/lib/session';

// The rows a rate sheet import could not read, as a CSV to fix and re-import (02 §2.11.2 step 6). The
// sheet must belong to the signed-in user's tenant; anything else is a 404.

const notFound = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });

export function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withRequestContext(async () => {
    const user = await getCurrentUser();
    if (!user || !user.tenantId || user.role === 'operator') return notFound();
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) return notFound();
    const sheet = await pricingRepo.getRateSheet(await scopeFor(user), id);
    if (!sheet) return notFound();
    const rows = sheet.importErrors as Array<{ row: number; message: string }>;
    const body = ['row,problem', ...rows.map((e) => `${csvCell(e.row)},${csvCell(e.message)}`)].join('\n');
    const name = `${sheet.name.replace(/[^\w ,.-]/g, '_')} - rows not imported.csv`;
    return new Response(`${body}\n`, {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="${name.replace(/"/g, '_')}"`,
        'cache-control': 'no-store',
      },
    });
  });
}
