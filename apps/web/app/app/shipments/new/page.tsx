import { organizationsRepo } from '@marsa/db';
import { Breadcrumbs } from '@marsa/ui';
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
      mainClassName="tight"
      mobile={{ title: 'New shipment', back: { href: '/app/shipments', label: 'Shipments' } }}
      shared={
        <>
          <div className="only-desktop">
            <Breadcrumbs
              items={[{ label: 'Shipments', href: '/app/shipments' }, { label: 'New shipment' }]}
            />
          </div>
          <header className="stack" style={{ gap: 4 }}>
            <h1 className="h1 detail-title">New shipment</h1>
            <span className="meta">
              Its document checklist is created from your requirement templates; your crew links emails to it
              from now on.
            </span>
          </header>
          <NewShipmentForm customers={customers.map((c) => ({ value: c.id, label: c.name }))} />
        </>
      }
    />
  );
}
