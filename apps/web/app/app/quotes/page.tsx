import { isRoleInPackage } from '@marsa/core/crew';
import { canRecordQuoteOutcome } from '@marsa/core/roles';
import { tenantsRepo } from '@marsa/db';
import { MobileIconButton, Plus } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../_shell/screen';
import { DesktopPipeline, loadPipeline, MobilePipeline, type Stage } from './_components/pipeline';

export const metadata: Metadata = { title: 'Quotes' };

const STAGES: Stage[] = ['drafted', 'sent', 'followed_up', 'won'];

export default async function QuotesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const query = await searchParams;
  const { scope, user } = await requireAppUser('/app/quotes');
  const canAct = canRecordQuoteOutcome(user);
  const [tenant, rules, now] = await Promise.all([
    tenantsRepo.getTenant(scope),
    tenantsRepo.getRules(scope),
    businessNow(scope),
  ]);
  // Quotes are part of the Growth package (Pricing Officer); hidden from the nav otherwise (02 §2.3).
  if (!isRoleInPackage('pricing_officer', tenant.package)) notFound();
  const data = await loadPipeline(scope, {
    kind: query.period === 'week' ? 'week' : 'month',
    now,
    timeZone: tenant.timezone,
    country: tenant.country,
    rules,
    canAct,
  });
  const stage = STAGES.find((s) => s === query.stage) ?? 'drafted';
  return (
    <AppScreen
      active="quotes"
      desktop={<DesktopPipeline data={data} />}
      mobile={{
        title: 'Quote pipeline',
        subtitle: 'Pricing, Procurement, Sales',
        tabBar: true,
        // Without the right to request a quote the "+" would lead to a refusal; the search button
        // that every top-level screen carries takes its place.
        ...(canAct
          ? {
              actions: (
                <MobileIconButton
                  label="New quote"
                  href="/app/quotes/new"
                  className="mm-ib--accent"
                  icon={<Plus size={18} strokeWidth={2.4} aria-hidden="true" />}
                />
              ),
            }
          : {}),
        body: <MobilePipeline data={data} stage={stage} />,
      }}
    />
  );
}
