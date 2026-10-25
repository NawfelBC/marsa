import { CREW } from '@marsa/core/crew';
import { localDateString } from '@marsa/core/time';
import { modeLabel, routeLabel } from '@marsa/core/shipments';
import { shipmentViewsRepo, tenantsRepo } from '@marsa/db';
import ExcelJS from 'exceljs';
import type { NextRequest } from 'next/server';
import { parseListQuery } from '@/lib/shipment-filters';
import { tracedRoute, withRequestContext } from '@/lib/request-context';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';

// Export to Excel (02 §2.6): the same rows as the list with the current filter, every page.
function handle(request: NextRequest) {
  return withRequestContext(async () => {
    const { scope } = await requireAppUser('/app/shipments');
    const tenant = await tenantsRepo.getTenant(scope);
    const { filter } = parseListQuery(Object.fromEntries(request.nextUrl.searchParams));
    const now = await businessNow(scope);
    const rows = await shipmentViewsRepo.allRows(scope, { filter, now, timeZone: tenant.timezone });

    const book = new ExcelJS.Workbook();
    book.creator = 'Marsa';
    const sheet = book.addWorksheet('Shipments');
    sheet.columns = [
      { header: 'Shipment', key: 'ref', width: 13 },
      { header: 'Customer', key: 'customer', width: 30 },
      { header: 'Mode', key: 'mode', width: 16 },
      { header: 'Route', key: 'route', width: 30 },
      { header: 'Key date', key: 'date', width: 16 },
      { header: 'Documents received', key: 'received', width: 12 },
      { header: 'Documents required', key: 'required', width: 12 },
      { header: 'Status', key: 'status', width: 24 },
      { header: 'Handled by', key: 'who', width: 24 },
    ];
    sheet.getRow(1).font = { bold: true };
    for (const r of rows) {
      sheet.addRow({
        ref: r.ref,
        customer: r.customerName ?? '',
        mode: modeLabel(r.mode, r.containers, r.packageType),
        route: routeLabel(r.originName, r.destinationName),
        date: r.keyDate.label,
        received: r.documents.received,
        required: r.documents.required,
        status: r.state.label,
        who: CREW[r.state.handledBy].title,
      });
    }
    const buffer = await book.xlsx.writeBuffer();
    const filename = `shipments-${localDateString(now, tenant.timezone)}.xlsx`;
    return new Response(buffer as ArrayBuffer, {
      headers: {
        'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'content-disposition': `attachment; filename="${filename}"`,
        'cache-control': 'no-store',
      },
    });
  });
}

export const GET = tracedRoute(handle);
