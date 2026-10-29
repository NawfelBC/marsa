import { CREW } from '@marsa/core/crew';
import { clockTime, shortDate } from '@marsa/core/metrics';
import { shipmentsRepo } from '@marsa/db';
import { Breadcrumbs, Button, EmptyState, Section, Timeline } from '@marsa/ui';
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
          <Button href={`${base}/activity?page=${page - 1}`} size="sm">
            Newer
          </Button>
        ) : (
          <span />
        )}
        <span className="meta num">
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
      mainClassName="sd"
      desktop={
        <>
          <header className="sd-head">
            <Breadcrumbs
              items={[
                { label: 'Shipments', href: '/app/shipments' },
                { label: shipment.ref, href: base },
                { label: 'Activity' },
              ]}
            />
            <div className="sd-head-text">
              <h1 className="h1 sd-title">All activity</h1>
              <span className="meta num">{`${total} events on ${shipment.ref}`}</span>
            </div>
          </header>
          <nav className="tabs" aria-label="Shipment sections">
            <a href={base}>Overview</a>
            <a href={`${base}?tab=documents`}>Documents</a>
            <a href={`${base}?tab=emails`}>Emails</a>
            <a href={`${base}/activity`} className="on" aria-current="page">
              Activity
            </a>
          </nav>
          <div className="sd-cols">
            <section className="sd-main" aria-label="Timeline">
              <NoteForm shipmentRef={shipment.ref} />
              {timeline}
              {paging}
            </section>
            <div className="sd-aside">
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
            <h1 className="sr-only">{`All activity, ${shipment.ref}`}</h1>
            <div className="group pad-m">
              <NoteForm shipmentRef={shipment.ref} />
            </div>
            <Section title="Timeline" action={<span className="meta num">{`${total} events`}</span>}>
              <div className="group pad-m stack" style={{ gap: 12 }}>
                {timeline}
                {paging}
              </div>
            </Section>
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
