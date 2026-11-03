import { shipmentsRepo } from '@marsa/db';
import { Breadcrumbs, Section } from '@marsa/ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DesktopReplace } from '../../../_components/desktop-replace';
import { HistorySection } from '../../../_components/history';
import { shellData } from '../../../_shell/data';
import { AppScreen } from '../../../_shell/screen';
import { NoteForm } from '../note-form';
import { activityPageNumber, shipmentActivity } from './activity-view';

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
  const page = activityPageNumber((await searchParams).page);
  const tz = tenant.timezone;
  const base = `/app/shipments/${encodeURIComponent(shipment.ref)}`;
  const { timeline, paging, total } = await shipmentActivity({
    scope,
    shipmentId: shipment.id,
    timeZone: tz,
    page,
    pageHref: (p) => `${base}/activity?page=${p}`,
  });
  // A desktop shows the activity as the shipment page's Activity tab, under the shipment's own header.
  const tabHref = `${base}?tab=activity${page > 1 ? `&page=${page}` : ''}`;
  return (
    <AppScreen
      active="shipments"
      mainClassName="sd"
      desktop={
        <>
          <DesktopReplace href={tabHref} />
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
            <a href={`${base}?tab=activity`} className="on" aria-current="page">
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
