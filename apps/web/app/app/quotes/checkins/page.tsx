import { isRoleInPackage } from '@marsa/core/crew';
import { canRecordQuoteOutcome } from '@marsa/core/roles';
import { salesRepo, tenantsRepo } from '@marsa/db';
import { Card, Chip, EmptyState, Stack } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../../_shell/screen';
import { quietRow } from '../_lib/view';
import { CheckinActions } from '../forms';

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
          <div className="m-head" style={{ alignItems: 'flex-end' }}>
            <Stack gap={6}>
              <nav className="m-crumbs" aria-label="Breadcrumb">
                <a href="/app/quotes">Quotes</a>
                <span aria-hidden="true">/</span>
                <span>Check-ins</span>
              </nav>
              <h1 className="m-h1">Customers gone quiet</h1>
              <p className="m-sub">
                Regular customers who stopped shipping, with a check-in drafted by the Sales Coordinator. Put
                one up for approval to send it, or dismiss it.
              </p>
            </Stack>
          </div>
          {query.dismissed ? (
            <p role="status">
              <Chip tone="ok" dot>
                Dismissed. The Sales Coordinator will not suggest it again for at least 30 days.
              </Chip>
            </p>
          ) : null}
          {rows.length === 0 ? (
            <Card>
              <EmptyState>
                No check-ins waiting. The Sales Coordinator looks for quiet customers every Monday.
              </EmptyState>
            </Card>
          ) : (
            rows.map((r) => (
              <Card as="section" key={r.id} aria-label={r.name} className="m-stack" style={{ gap: 12 }}>
                <div className="m-head">
                  <Stack gap={4}>
                    <h2 className="m-h3">
                      <a href={`/app/customers/${r.organizationId}`} className="qp-plain">
                        {r.name}
                      </a>
                    </h2>
                    <span className="m-desc">
                      Usually {r.usually} · last shipment {r.lastShipment}
                    </span>
                  </Stack>
                  <Chip tone={r.lostVolume.tone} dot>
                    {r.lostVolume.label} lost volume
                  </Chip>
                </div>
                <div className="m-inset m-stack" style={{ gap: 6, padding: 14 }}>
                  <span className="m-meta">
                    {r.draft.to ? `To ${r.draft.to}` : 'No contact email yet'}
                    {r.draft.subject ? ` · ${r.draft.subject}` : ''}
                  </span>
                  <p style={{ margin: 0, fontSize: 14, lineHeight: 1.7, whiteSpace: 'pre-line' }} dir="auto">
                    {r.draft.body}
                  </p>
                </div>
                {allowed ? (
                  <CheckinActions checkinId={r.id} ready={r.ready} name={r.name} actingAs={actingAs} />
                ) : (
                  <span className="m-desc">
                    Only the owner, management or sales can send or dismiss check-ins.
                  </span>
                )}
              </Card>
            ))
          )}
        </>
      }
    />
  );
}
