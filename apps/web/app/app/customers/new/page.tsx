import { canRecordQuoteOutcome } from '@marsa/core/roles';
import { Breadcrumbs } from '@marsa/ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../../_shell/screen';
import { CustomerForm } from '../forms';

export const metadata: Metadata = { title: 'New customer' };

// "Add customer" (02 §2.13, in the system of design/screens/Customers): a company's existing accounts,
// added before any of them has emailed.

const EMPTY = { name: '', emails: [], phones: [], preferredLanguage: 'en' as const, paymentTermsDays: null };

export default async function NewCustomerPage() {
  const { user } = await requireAppUser('/app/customers/new');
  if (!canRecordQuoteOutcome(user)) notFound();
  return (
    <AppScreen
      active="customers"
      mainClassName="tight"
      mobile={{ title: 'New customer', back: { href: '/app/customers', label: 'Customers' } }}
      shared={
        <>
          <header className="stack" style={{ gap: 10 }}>
            <div className="only-desktop">
              <Breadcrumbs
                items={[{ label: 'Customers', href: '/app/customers' }, { label: 'New customer' }]}
              />
            </div>
            <div className="stack" style={{ gap: 4 }}>
              <h1 className="h1 detail-title">New customer</h1>
              <span className="meta">
                The crew recognises their emails from the addresses and domains given here, and the Credit
                Controller uses the payment terms.
              </span>
            </div>
          </header>
          <div className="panel cu-form">
            <CustomerForm customer={EMPTY} actingAs={user.operator ? user.name : null} />
          </div>
        </>
      }
    />
  );
}
