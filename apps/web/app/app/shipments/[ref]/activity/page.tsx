import { CREW } from '@marsa/core/crew';
import { clockTime, shortDate } from '@marsa/core/metrics';
import { shipmentsRepo } from '@marsa/db';
import {
  Breadcrumbs,
  Button,
  Card,
  EmptyState,
  MobileCard,
  MobileSection,
  PageHead,
  Timeline,
} from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { HistorySection } from '../../../_components/history';
import { shellData } from '../../../_shell/data';
import { AppScreen } from '../../../_shell/screen';
import { NoteForm } from '../note-form';

export const metadata: Metadata = { title: 'Shipment activity' };

// Every timeline event of one shipment (02 §2.6 "All activity"), newest first and 100 to a page, with
// notes people add and the shipment's audit history.

export default async function ShipmentActivityPage({
  params,
  searchParams,
}: {
  params: Promise<{ ref: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  const ref = decodeURIComponent((await params).ref);
  const { scope, tenant } = await shellData();
  const shipment = await shipmentsRepo.getShipmentByRef(scope, ref);
  if (!shipment) notFound();
  const requested = Number((await searchParams).page ?? '1');
  const page = Number.isInteger(requested) && requested > 0 ? requested : 1;
  const { events, total } = await shipmentsRepo.activityPage(scope, shipment.id, page);
  const pages = Math.max(1, Math.ceil(total / shipmentsRepo.ACTIVITY_PAGE_SIZE));
  const tz = tenant.timezone;
  const base = `/app/shipments/${encodeURIComponent(shipment.ref)}`;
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
    meta: `${shortDate(e.occurredAt, tz)} ${clockTime(e.occurredAt, tz)}${
      e.actorRoleKey ? ` · ${CREW[e.actorRoleKey].title}` : ''
    }`,
    state: page === 1 && i === 0 ? ('now' as const) : ('done' as const),
  }));
  const timeline =
    items.length === 0 ? (
      <EmptyState>No activity yet.</EmptyState>
    ) : (
      <Timeline label="Shipment timeline" items={items} />
    );
  const paging =
    pages > 1 ? (
      <nav aria-label="Pages" className="m-cluster" style={{ gap: 8, justifyContent: 'space-between' }}>
        {page > 1 ? (
          <Button href={`${base}/activity?page=${page - 1}`} size="sm">
            Newer
          </Button>
        ) : (
          <span />
        )}
        <span className="m-meta">
          Page {page} of {pages} · {total} events
        </span>
        {page < pages ? (
          <Button href={`${base}/activity?page=${page + 1}`} size="sm">
            Older
          </Button>
        ) : (
          <span />
        )}
      </nav>
    ) : null;
  return (
    <AppScreen
      active="shipments"
      desktop={
        <>
          <Breadcrumbs
            items={[
              { label: 'Shipments', href: '/app/shipments' },
              { label: shipment.ref, href: base },
              { label: 'All activity' },
            ]}
          />
          <PageHead eyebrow={shipment.ref} title="All activity" sub={`${total} events on this shipment`} />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
            <Card
              as="section"
              aria-label="Timeline"
              style={{ flex: '3 1 560px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}
            >
              <NoteForm shipmentRef={shipment.ref} />
              {timeline}
              {paging}
            </Card>
            <div style={{ flex: '2 1 320px', minWidth: 0 }}>
              <HistorySection
                scope={scope}
                subjectType="shipment"
                subjectIds={[shipment.id]}
                timeZone={tz}
                variant="desktop"
              />
            </div>
          </div>
        </>
      }
      mobile={{
        title: 'All activity',
        subtitle: shipment.ref,
        back: { href: base, label: `Back to ${shipment.ref}` },
        body: (
          <>
            <MobileSection title="Add a note">
              <MobileCard>
                <NoteForm shipmentRef={shipment.ref} />
              </MobileCard>
            </MobileSection>
            <MobileSection title="Timeline" aside={<span className="mm-meta">{`${total} events`}</span>}>
              <MobileCard style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {timeline}
                {paging}
              </MobileCard>
            </MobileSection>
            <HistorySection
              scope={scope}
              subjectType="shipment"
              subjectIds={[shipment.id]}
              timeZone={tz}
              variant="mobile"
            />
          </>
        ),
      }}
    />
  );
}
