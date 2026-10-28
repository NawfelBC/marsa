import { canRecordQuoteOutcome } from '@marsa/core/roles';
import { Breadcrumbs, Card, PageHead } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../../_shell/screen';
import { CustomerForm } from '../forms';

export const metadata: Metadata = { title: 'New customer' };

const EMPTY = { name: '', emails: [], phones: [], preferredLanguage: 'en' as const, paymentTermsDays: null };

export default async function NewCustomerPage() {
  const { user } = await requireAppUser('/app/customers/new');
  if (!canRecordQuoteOutcome(user)) notFound();
  return (
    <AppScreen
      active={null}
      mobile={{ title: 'New customer', back: { href: '/app/customers', label: 'Back to customers' } }}
      shared={
        <>
          <div className="only-desktop">
            <Breadcrumbs
              items={[{ label: 'Customers', href: '/app/customers' }, { label: 'New customer' }]}
            />
          </div>
          <PageHead
            title="New customer"
            sub="The crew recognises their emails from the addresses and domains given here, and the Credit Controller uses the payment terms."
          />
          <Card style={{ maxWidth: 760 }}>
            <CustomerForm customer={EMPTY} actingAs={user.operator ? user.name : null} />
          </Card>
        </>
      }
    />
  );
}
