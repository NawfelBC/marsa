import { CREW } from '@marsa/core/crew';
import { clockTime, shortDate } from '@marsa/core/metrics';
import { shipmentsRepo, type TenantDb } from '@marsa/db';
import { Button, EmptyState, Timeline } from '@marsa/ui';

// Every timeline event of one shipment (02 §2.6 "All activity"), newest first and 100 to a page: shared by
// the shipment page's Activity tab and the phone's activity screen.

export async function shipmentActivity({
  scope,
  shipmentId,
  timeZone,
  page,
  pageHref,
}: {
  scope: TenantDb;
  shipmentId: string;
  timeZone: string;
  page: number;
  /** Where the Newer / Older buttons go. */
  pageHref: (page: number) => string;
}) {
  const { events, total } = await shipmentsRepo.activityPage(scope, shipmentId, page);
  const pages = Math.max(1, Math.ceil(total / shipmentsRepo.ACTIVITY_PAGE_SIZE));
  const items = events.map((e, i) => ({
    id: e.id,
    title: e.body ? (
      <>
        {e.title}
        <span style={{ display: 'block', fontWeight: 400, whiteSpace: 'pre-line', marginTop: 4 }}>
          {e.body}
        </span>
      </>
    ) : (
      e.title
    ),
    meta: `${shortDate(e.occurredAt, timeZone)} ${clockTime(e.occurredAt, timeZone)}${
      e.actorRoleKey ? ` · ${CREW[e.actorRoleKey].title}` : ''
    }`,
    state: page === 1 && i === 0 ? ('now' as const) : ('done' as const),
  }));
  const timeline =
    items.length === 0 ? (
      <EmptyState title="No activity yet">
        Emails, documents, the crew&rsquo;s work and notes appear here.
      </EmptyState>
    ) : (
      <Timeline label="Shipment timeline" items={items} />
    );
  const paging =
    pages > 1 ? (
      <nav aria-label="Pages" className="cluster" style={{ gap: 8, justifyContent: 'space-between' }}>
        {page > 1 ? (
          <Button href={pageHref(page - 1)} size="sm">
            Newer
          </Button>
        ) : (
          <span />
        )}
        <span className="meta num">
          Page {page} of {pages} · {total} events
        </span>
        {page < pages ? (
          <Button href={pageHref(page + 1)} size="sm">
            Older
          </Button>
        ) : (
          <span />
        )}
      </nav>
    ) : null;
  return { timeline, paging, total };
}

/** A `?page=` value: a positive whole number, else the first page. */
export function activityPageNumber(value: unknown): number {
  const n = Number(typeof value === 'string' ? value : '1');
  return Number.isInteger(n) && n > 0 ? n : 1;
}
