import { organizationsRepo } from '@marsa/db';
import { Breadcrumbs, Card, PageHead } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { shellData } from '../../_shell/data';
import { AppScreen } from '../../_shell/screen';
import { NewShipmentForm } from './form';

export const metadata: Metadata = { title: 'New shipment' };

export default async function NewShipmentPage() {
  const { scope } = await shellData();
  const customers = await organizationsRepo.listOrganizations(scope, { kind: 'customer' });
  return (
    <AppScreen
      active="shipments"
      mobile={{ title: 'New shipment', back: { href: '/app/shipments', label: 'Back to shipments' } }}
      shared={
        <>
          <div className="only-desktop">
            <Breadcrumbs
              items={[{ label: 'Shipments', href: '/app/shipments' }, { label: 'New shipment' }]}
            />
          </div>
          <PageHead
            title="New shipment"
            sub="Its document checklist is created from your requirement templates; your crew links emails to it from now on."
          />
          <Card style={{ maxWidth: 760 }}>
            <NewShipmentForm customers={customers.map((c) => ({ value: c.id, label: c.name }))} />
          </Card>
        </>
      }
    />
  );
}
