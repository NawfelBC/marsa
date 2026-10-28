import { formatNumber } from '@marsa/core/format';
import { shortDate } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import { canWorkTenders } from '@marsa/core/roles';
import { organizationsRepo, tenantsRepo, tendersRepo } from '@marsa/db';
import { Card, Cell, Chip, DataTable, EmptyState, GroupedList, PageHead } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { requireAppUser } from '@/lib/session';
import { AutoRefresh } from '../../_components/auto-refresh';
import { AppScreen } from '../_shell/screen';
import { STATUS, isWorking } from './_lib/view';
import { UploadTenderButton } from './forms';

export const metadata: Metadata = { title: 'Tenders' };

// Tenders (02 §3.12 UI, not in the mockups; built in the kit): every tender with its customer, lanes,
// what is priced and what is a gap, the deadline and where it stands.

export default async function TendersPage() {
  const { scope, user } = await requireAppUser('/app/tenders');
  const [tenant, tenders, customers] = await Promise.all([
    tenantsRepo.getTenant(scope),
    tendersRepo.listTenders(scope),
    organizationsRepo.listOrganizations(scope, { kind: 'customer' }),
  ]);
  const tz = tenant.timezone;
  const rows = tenders.map(({ tender, customerName }) => ({
    ...tender,
    customer: customerName ? displayOrganizationName(customerName) : '—',
    deadline: tender.deadlineAt ? shortDate(tender.deadlineAt, tz) : '—',
  }));
  const canWork = canWorkTenders(user);
  const actingAs = user.operator ? user.name : null;
  const options = customers.map((c) => ({ id: c.id, name: displayOrganizationName(c.name) }));
  const upload = (size: 'md' | 'lg') =>
    canWork ? <UploadTenderButton customers={options} actingAs={actingAs} size={size} /> : null;
  const empty = (
    <EmptyState title="No tenders yet">
      Upload a customer&rsquo;s tender file: the Tender Analyst maps its columns, prices every lane from your
      rates and lists the gaps for your partners.
    </EmptyState>
  );
  const status = (s: (typeof rows)[number]['status']) => <Chip tone={STATUS[s].tone}>{STATUS[s].text}</Chip>;
  return (
    <AppScreen
      active="tenders"
      desktop={
        <>
          {rows.some((r) => isWorking(r.status)) ? <AutoRefresh seconds={4} /> : null}
          <PageHead
            eyebrow="Tender Analyst"
            title="Tenders"
            sub="A customer's tender priced from your rates, in their own file. Gaps go to your partners."
            actions={upload('md')}
          />
          <Card padded={false} className="m-pad">
            <DataTable
              caption="Tenders"
              rows={rows}
              rowKey={(r) => r.id}
              empty={empty}
              columns={[
                { key: 'customer', header: 'Customer', render: (r) => r.customer },
                {
                  key: 'name',
                  header: 'Tender',
                  render: (r) => (
                    <a href={`/app/tenders/${r.id}`} className="qp-plain">
                      {r.name}
                    </a>
                  ),
                },
                { key: 'lanes', header: 'Lanes', align: 'right', render: (r) => formatNumber(r.laneCount) },
                {
                  key: 'priced',
                  header: 'Priced',
                  align: 'right',
                  render: (r) => formatNumber(r.pricedCount),
                },
                {
                  key: 'gaps',
                  header: 'Gaps',
                  align: 'right',
                  render: (r) => (r.gapCount ? <Chip tone="warn">{formatNumber(r.gapCount)}</Chip> : '0'),
                },
                { key: 'deadline', header: 'Deadline', render: (r) => r.deadline },
                { key: 'status', header: 'Status', render: (r) => status(r.status) },
              ]}
            />
          </Card>
        </>
      }
      mobile={{
        title: 'Tenders',
        subtitle: tenant.name,
        back: { href: '/app/more', label: 'More' },
        tabBar: true,
        body: (
          <>
            {rows.some((r) => isWorking(r.status)) ? <AutoRefresh seconds={4} /> : null}
            <h1 className="m-sr">Tenders</h1>
            {upload('lg')}
            {rows.length === 0 ? (
              empty
            ) : (
              <GroupedList label="Tenders">
                {rows.map((r) => (
                  <Cell
                    key={r.id}
                    href={`/app/tenders/${r.id}`}
                    title={r.name}
                    desc={`${r.customer} · ${formatNumber(r.pricedCount)} of ${formatNumber(r.laneCount)} priced`}
                    value={status(r.status)}
                  />
                ))}
              </GroupedList>
            )}
          </>
        ),
      }}
    />
  );
}
