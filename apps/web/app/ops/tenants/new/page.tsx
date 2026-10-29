import { PACKAGES } from '@marsa/core/crew';
import { Breadcrumbs, Input, Label, Panel, Select } from '@marsa/ui';
import type { Metadata } from 'next';
import { requireOperator } from '@/lib/session';
import { OpsHead } from '../../_components/ops-head';
import { createTenantAction } from '../actions';
import { OpsForm } from '../forms';

export const metadata: Metadata = { title: 'New tenant' };

// Setting up a client (01 §6.6): the company, its package (the crew starts in draft-only, D9) and an
// invitation to its owner. Connections, settings and the baseline follow on the tenant's page.

export default async function NewTenantPage() {
  await requireOperator();
  return (
    <>
      <OpsHead
        stacked
        above={<Breadcrumbs items={[{ label: 'Tenants', href: '/ops/tenants' }, { label: 'New tenant' }]} />}
        title="New tenant"
        meta="The crew starts in draft-only: nothing is sent until you raise its modes after the golden test."
      />
      <Panel padded className="ops-narrow">
        <OpsForm
          action={createTenantAction}
          hidden={{}}
          submit="Create and invite the owner"
          variant="primary"
        >
          <div className="ops-fields">
            <Label label="Company name">
              <Input name="name" required maxLength={160} placeholder="Gulf Forwarding LLC" />
            </Label>
            <Label label="Short name (in links)">
              <Input name="slug" required pattern="[a-z0-9][a-z0-9\-]{1,40}" placeholder="gulf-forwarding" />
            </Label>
            <Label label="Shipment reference prefix">
              <Input name="refPrefix" required maxLength={5} placeholder="GFL" />
            </Label>
            <Label label="Package">
              <Select
                name="package"
                defaultValue="core"
                options={PACKAGES.map((p) => ({ value: p, label: p[0]!.toUpperCase() + p.slice(1) }))}
              />
            </Label>
            <Label label="Time zone">
              <Input name="timezone" required defaultValue="Asia/Dubai" />
            </Label>
            <Label label="Currency">
              <Input name="currency" required defaultValue="AED" maxLength={3} />
            </Label>
            <Label label="Owner's name">
              <Input name="ownerName" required maxLength={120} />
            </Label>
            <Label label="Owner's email">
              <Input name="ownerEmail" type="email" required />
            </Label>
          </div>
        </OpsForm>
      </Panel>
    </>
  );
}
