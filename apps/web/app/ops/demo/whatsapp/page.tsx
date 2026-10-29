import { forTenant, opsRepo, systemContext } from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import { EmptyState, PageHeader } from '@marsa/ui';
import type { Metadata } from 'next';
import { AutoRefresh } from '@/app/_components/auto-refresh';
import { db } from '@/lib/server';
import { opsContext, param, type SearchParams } from '../../_lib/context';
import { pickDemoTenant } from '../../_lib/demo';
import { SimulatorView } from './_components/phone';
import { loadSimulator, type Contact } from './_lib/load';
import { simulateInboundAction } from './actions';
import { KioskLink, RevokeKioskLinks, SendBriefNow } from './forms';

export const metadata: Metadata = { title: 'WhatsApp simulator' };

// The WhatsApp phone simulator (09 §3.8, Owner brief mockup): the demo tenant's number and the people it
// talks to. The owner's conversation shows each morning brief as the template card with its buttons;
// typing as a contact goes through the same inbound path as real WhatsApp, so the crew answers for real.

export default async function WhatsAppSimulatorPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { op, tenantId } = await opsContext(sp);
  const listed = pickDemoTenant(await opsRepo.listTenantsForOps(op), tenantId);
  if (!listed) {
    return (
      <>
        <PageHeader eyebrow="Demo" title="WhatsApp simulator" />
        <div className="panel">
          <EmptyState title="No demo tenant">Run the seed to create the demo tenant.</EmptyState>
        </div>
      </>
    );
  }
  const scope = forTenant(db(), systemContext(listed.id, currentTraceId()));
  const { tenant, contacts, contact, items } = await loadSimulator(scope, param(sp, 'c') ?? null);
  const href = (c: Contact) => `/ops/demo/whatsapp?tenant=${listed.id}&c=${encodeURIComponent(c.number)}`;

  return (
    <>
      <AutoRefresh seconds={3} />
      <PageHeader
        eyebrow={`Demo · ${tenant.name}`}
        title="WhatsApp simulator"
        sub="The demo tenant's WhatsApp number. Type as a contact: the message arrives as real WhatsApp would."
        actions={
          <div className="wa-tools">
            <KioskLink tenantId={listed.id} />
            <RevokeKioskLinks tenantId={listed.id} />
            <SendBriefNow tenantId={listed.id} />
          </div>
        }
      />
      <SimulatorView
        tenantName={tenant.name}
        contacts={contacts}
        contact={contact}
        items={items}
        hrefFor={href}
        action={simulateInboundAction}
        fields={{ tenantId: listed.id }}
      />
    </>
  );
}
