import { randomUUID } from 'node:crypto';
import { isRoleInPackage } from '@marsa/core/crew';
import { displayOrganizationName } from '@marsa/core/names';
import { canRecordQuoteOutcome } from '@marsa/core/roles';
import { organizationsRepo, tenantsRepo } from '@marsa/db';
import { Card, EmptyState, Stack } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../../_shell/screen';
import { NewQuoteForm } from '../forms';

export const metadata: Metadata = { title: 'New quote' };

// "New quote" (02 §2.9): a request taken by phone or in person, typed in; it runs the same pricing
// pipeline as an email and ends as a draft to approve.

export default async function NewQuotePage() {
  const { scope, user } = await requireAppUser('/app/quotes/new');
  const tenant = await tenantsRepo.getTenant(scope);
  if (!isRoleInPackage('pricing_officer', tenant.package)) notFound();
  const customers = await organizationsRepo.listOrganizations(scope, { kind: 'customer' });
  const allowed = canRecordQuoteOutcome(user);
  return (
    <AppScreen
      active="quotes"
      mobile={{
        title: 'New quote',
        subtitle: 'Pricing Officer',
        back: { href: '/app/quotes', label: 'Quotes' },
      }}
      shared={
        <>
          <div className="m-head" style={{ alignItems: 'flex-end' }}>
            <Stack gap={6}>
              <nav className="m-crumbs" aria-label="Breadcrumb">
                <a href="/app/quotes">Quotes</a>
                <span aria-hidden="true">/</span>
                <span>New quote</span>
              </nav>
              <h1 className="m-h1">New quote</h1>
              <p className="m-sub">
                For a request taken by phone or in person. The Pricing Officer prices it from your rate sheets
                and drafts the reply for you to approve.
              </p>
            </Stack>
          </div>
          <Card as="section" aria-label="The request">
            {allowed ? (
              <NewQuoteForm
                requestKey={randomUUID()}
                customers={customers.map((c) => ({ id: c.id, name: displayOrganizationName(c.name) }))}
                actingAs={user.operator ? user.name : null}
              />
            ) : (
              <EmptyState>Only the owner, management or sales can request a quote.</EmptyState>
            )}
          </Card>
        </>
      }
    />
  );
}
