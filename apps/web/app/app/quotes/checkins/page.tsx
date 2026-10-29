import { isRoleInPackage } from '@marsa/core/crew';
import { canRecordQuoteOutcome } from '@marsa/core/roles';
import { salesRepo, tenantsRepo } from '@marsa/db';
import { Badge, Breadcrumbs, DesktopOnly, EmptyState, PageHeader, StatusDot } from '@marsa/ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../../_shell/screen';
import { quietRow } from '../_lib/view';
import { CheckinActions } from './forms';

export const metadata: Metadata = { title: 'Check-ins' };

// "Review check-ins" (02 §2.9, §3.8): each customer gone quiet with the check-in the Sales Coordinator
// drafted. Nothing is sent from here: "Put up for approval" makes the approval (D8), from quotes@.

export default async function CheckinsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const query = await searchParams;
  const { scope, user } = await requireAppUser('/app/quotes/checkins');
  const [tenant, now] = await Promise.all([tenantsRepo.getTenant(scope), businessNow(scope)]);
  if (!isRoleInPackage('sales_coordinator', tenant.package)) notFound();
  const rows = (await salesRepo.openCheckins(scope)).map((c) => quietRow(c, now, tenant.timezone));
  const allowed = canRecordQuoteOutcome(user);
  const actingAs = user.operator ? user.name : null;
  return (
    <AppScreen
      active="quotes"
      mobile={{
        title: 'Check-ins',
        subtitle: 'Sales Coordinator',
        back: { href: '/app/quotes', label: 'Quotes' },
      }}
      shared={
        <>
          <DesktopOnly>
            <Breadcrumbs items={[{ label: 'Quotes', href: '/app/quotes' }, { label: 'Check-ins' }]} />
          </DesktopOnly>
          <PageHeader
            title="Customers gone quiet"
            sub="Regular customers who stopped shipping, with a check-in drafted by the Sales Coordinator. Put one up for approval to send it, or dismiss it."
          />
          {query.dismissed ? (
            <p role="status" className="ap-note">
              <StatusDot tone="ok">
                Dismissed. The Sales Coordinator will not suggest it again for at least 30 days.
              </StatusDot>
            </p>
          ) : null}
          {rows.length === 0 ? (
            <div className="panel">
              <EmptyState title="No check-ins waiting">
                The Sales Coordinator looks for quiet customers every Monday.
              </EmptyState>
            </div>
          ) : (
            rows.map((r) => (
              <section
                key={r.id}
                id={r.id}
                aria-label={r.name}
                className="panel pad stack"
                style={{ gap: 12 }}
              >
                <div className="kpi-line">
                  <div className="stack" style={{ gap: 2 }}>
                    <h2 className="h2">
                      <a href={`/app/customers/${r.organizationId}`}>{r.name}</a>
                    </h2>
                    <span className="meta num">
                      Usually {r.usually} · last shipment {r.lastShipment}
                    </span>
                  </div>
                  <Badge tone={r.lostVolume.tone}>{r.lostVolume.label} lost volume</Badge>
                </div>
                <div className="checkin-draft stack" style={{ gap: 6 }}>
                  <span className="meta">
                    {r.draft.to ? `To ${r.draft.to}` : 'No contact email yet'}
                    {r.draft.subject ? ` · ${r.draft.subject}` : ''}
                  </span>
                  <p className="next-letter" dir="auto">
                    {r.draft.body}
                  </p>
                </div>
                {allowed ? (
                  <CheckinActions checkinId={r.id} ready={r.ready} name={r.name} actingAs={actingAs} />
                ) : (
                  <span className="meta">
                    Only the owner, management or sales can send or dismiss check-ins.
                  </span>
                )}
              </section>
            ))
          )}
        </>
      }
    />
  );
}
