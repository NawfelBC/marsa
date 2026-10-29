import { EmptyState } from '@marsa/ui';
import { Link2Off } from 'lucide-react';
import type { Metadata } from 'next';
import { AutoRefresh } from '@/app/_components/auto-refresh';
import { SimulatorView } from '@/app/ops/demo/whatsapp/_components/phone';
import { loadSimulator, type Contact } from '@/app/ops/demo/whatsapp/_lib/load';
import { kioskScope } from '@/lib/kiosk';
import { kioskInboundAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'WhatsApp', robots: { index: false } };

// The WhatsApp simulator full screen, without the operator console (09 §3.8 `?kiosk=1`): opened on the
// phone handed to the owner through a 12-hour kiosk link instead of a sign-in.

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function KioskWhatsAppPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const token = typeof sp.k === 'string' ? sp.k : null;
  const scope = await kioskScope(token);
  if (!scope || !token) {
    return (
      <main className="app wa-kiosk wa-kiosk-gone">
        <div className="panel">
          <EmptyState icon={<Link2Off size={18} aria-hidden />} title="This link has expired">
            Ask for a new kiosk link from the demo controls.
          </EmptyState>
        </div>
      </main>
    );
  }
  const { tenant, contacts, contact, items } = await loadSimulator(
    scope,
    typeof sp.c === 'string' ? sp.c : null,
  );
  const href = (c: Contact) =>
    `/demo/whatsapp?k=${encodeURIComponent(token)}&c=${encodeURIComponent(c.number)}`;
  return (
    <main className="app wa-kiosk">
      <AutoRefresh seconds={3} />
      <SimulatorView
        tenantName={tenant.name}
        contacts={contacts}
        contact={contact}
        items={items}
        hrefFor={href}
        action={kioskInboundAction}
        fields={{ k: token }}
      />
    </main>
  );
}
