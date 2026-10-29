import { randomUUID } from 'node:crypto';
import { isRoleInPackage } from '@marsa/core/crew';
import { displayOrganizationName } from '@marsa/core/names';
import { canRecordQuoteOutcome } from '@marsa/core/roles';
import { organizationsRepo, tenantsRepo } from '@marsa/db';
import { EmptyState } from '@marsa/ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../../_shell/screen';
import { NewQuoteForm } from '../forms';

export const metadata: Metadata = { title: 'New quote' };

// "New quote" (02 §2.9, design/screens/QuoteNew): a request taken by phone or in person, typed in; it runs
// the same pricing pipeline as an email and ends as a draft to approve.

export default async function NewQuotePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { customer } = await searchParams;
  const { scope, user } = await requireAppUser('/app/quotes/new');
  const tenant = await tenantsRepo.getTenant(scope);
  if (!isRoleInPackage('pricing_officer', tenant.package)) notFound();
  const customers = await organizationsRepo.listOrganizations(scope, { kind: 'customer' });
  const allowed = canRecordQuoteOutcome(user);
  return (
    <AppScreen
      active="quotes"
      mainClassName="tight"
      mobile={{
        title: 'New quote',
        subtitle: 'Pricing Officer',
        back: { href: '/app/quotes', label: 'Quotes' },
      }}
      shared={
        <>
          <header className="stack" style={{ gap: 4 }}>
            <h1 className="h1 detail-title">New quote</h1>
            <span className="meta">
              For a request taken by phone or in person. The Pricing Officer prices it from your rate sheets
              and drafts the reply for you to approve.
            </span>
          </header>
          {allowed ? (
            <NewQuoteForm
              requestKey={randomUUID()}
              customers={customers.map((c) => ({ id: c.id, name: displayOrganizationName(c.name) }))}
              // "New quote" on a customer's page opens with that customer chosen.
              customerId={customers.find((c) => c.id === customer)?.id}
              actingAs={user.operator ? user.name : null}
            />
          ) : (
            <div className="panel">
              <EmptyState title="Only the owner, management or sales can request a quote" />
            </div>
          )}
        </>
      }
    />
  );
}
