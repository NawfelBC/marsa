import 'server-only';
import { tenantsRepo } from '@marsa/db';
import { notFound } from 'next/navigation';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../../_shell/screen';
import { HistorySection } from '../../_components/history';
import {
  DesktopDetail,
  DesktopHead,
  DesktopStats,
  loadDetail,
  loadInvoices,
  MobileDetailCard,
  MobileOverview,
  noticeFor,
  parsePeriod,
  ReviewList,
} from './screen';

export type InvoicesQuery = Record<string, string | undefined>;

/**
 * `/app/invoices` (the first invoice needing review open on the right) and `/app/invoices/[id]` (that
 * invoice open; on a phone a screen of its own with a back button).
 */
export async function InvoicesPage({
  selectedId,
  query,
}: {
  selectedId: string | null;
  query: InvoicesQuery;
}) {
  const self = selectedId ? `/app/invoices/${selectedId}` : '/app/invoices';
  const { scope, user } = await requireAppUser(self);
  const [tenant, rules, now] = await Promise.all([
    tenantsRepo.getTenant(scope),
    tenantsRepo.getRules(scope),
    businessNow(scope),
  ]);
  const data = await loadInvoices(scope, { tenant, rules, now, period: parsePeriod(query.period) });
  const openId = selectedId ?? data.review[0]?.id ?? null;
  const detail = openId
    ? await loadDetail(scope, { id: openId, rules, now, timeZone: tenant.timezone, base: data.base })
    : null;
  if (selectedId && !detail) notFound();
  const actingAs = user.operator ? user.name : null;
  const fullPackage = tenant.package === 'full';
  const notice = noticeFor(query, detail?.supplier ?? null);

  const desktop = (
    <>
      <DesktopHead data={data} actingAs={actingAs} notice={notice} />
      <DesktopStats data={data} />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
        <ReviewList data={data} selectedId={detail?.id ?? null} actingAs={actingAs} />
        {detail ? <DesktopDetail detail={detail} actingAs={actingAs} fullPackage={fullPackage} /> : null}
      </div>
      {selectedId && detail ? (
        <HistorySection
          scope={scope}
          subjectType="supplier_invoice"
          subjectIds={[detail.id]}
          timeZone={tenant.timezone}
          variant="desktop"
        />
      ) : null}
    </>
  );

  if (selectedId && detail) {
    return (
      <AppScreen
        active="invoices"
        desktop={desktop}
        mobile={{
          title: `${detail.supplier}`,
          subtitle: `${detail.number} · Accounts Payable Officer`,
          back: { href: '/app/invoices', label: 'Invoices' },
          body: (
            <>
              {notice}
              <MobileDetailCard detail={detail} actingAs={actingAs} fullPackage={fullPackage} standalone />
              <HistorySection
                scope={scope}
                subjectType="supplier_invoice"
                subjectIds={[detail.id]}
                timeZone={tenant.timezone}
                variant="mobile"
              />
            </>
          ),
        }}
      />
    );
  }
  return (
    <AppScreen
      active="invoices"
      desktop={desktop}
      mobile={{
        title: 'Supplier invoices',
        subtitle: 'Accounts Payable Officer',
        body: (
          <>
            {notice}
            <MobileOverview data={data} detail={detail} actingAs={actingAs} fullPackage={fullPackage} />
          </>
        ),
      }}
    />
  );
}
