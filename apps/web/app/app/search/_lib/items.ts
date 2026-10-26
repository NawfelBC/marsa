import { formatMoney } from '@marsa/core/format';
import type { Mode } from '@marsa/core/enums';
import { modeLabel, routeLabel } from '@marsa/core/shipments';

// Search results as the palette and the results page show them: grouped, each with where it leads.

export type SearchGroup = 'shipments' | 'quotes' | 'invoices' | 'organizations' | 'messages';

export const GROUP_LABEL: Record<SearchGroup, string> = {
  shipments: 'Shipments',
  quotes: 'Quotes',
  invoices: 'Supplier invoices',
  organizations: 'Companies',
  messages: 'Emails and messages',
};

export interface SearchItem {
  group: SearchGroup;
  id: string;
  title: string;
  detail: string;
  /** Null when there is no page for it (a supplier company). */
  href: string | null;
}

export interface RawResults {
  shipments: Array<{
    id: string;
    ref: string;
    mode: string;
    originName: string | null;
    destinationName: string | null;
    customerName: string | null;
  }>;
  quotes: Array<{
    id: string;
    number: string;
    status: string;
    originName: string | null;
    destinationName: string | null;
    customerName: string | null;
  }>;
  invoices: Array<{
    id: string;
    invoiceNumber: string | null;
    totalMinor: number | null;
    currency: string;
    supplierName: string | null;
  }>;
  organizations: Array<{ id: string; name: string; kind: string; roles: string[] }>;
  messages: Array<{
    id: string;
    subject: string | null;
    fromName: string | null;
    fromAddress: string | null;
    channel: string;
    receivedAt: Date | string | null;
  }>;
}

const route = (o: string | null, d: string | null) => (o || d ? routeLabel(o, d) : null);
const join = (...parts: Array<string | null | undefined>) => parts.filter(Boolean).join(' · ');
const KIND: Record<string, string> = {
  customer: 'Customer',
  supplier: 'Supplier',
  carrier: 'Carrier',
  partner: 'Partner',
  agent: 'Agent',
};

export function searchItems(r: RawResults, options: { quotes: boolean }): SearchItem[] {
  return [
    ...r.shipments.map((s) => ({
      group: 'shipments' as const,
      id: s.id,
      title: s.ref,
      detail: join(
        s.customerName,
        modeLabel(s.mode as Mode, [], null, 'compact'),
        route(s.originName, s.destinationName),
      ),
      href: `/app/shipments/${encodeURIComponent(s.ref)}`,
    })),
    // Quotes exist only with the Pricing Officer (the Quotes screen is hidden on Core).
    ...(options.quotes ? r.quotes : []).map((q) => ({
      group: 'quotes' as const,
      id: q.id,
      title: q.number,
      detail: join(q.customerName, route(q.originName, q.destinationName), q.status.replace(/_/g, ' ')),
      href: `/app/quotes/${q.id}`,
    })),
    ...r.invoices.map((i) => ({
      group: 'invoices' as const,
      id: i.id,
      title: i.invoiceNumber ?? 'Invoice without a number',
      detail: join(
        i.supplierName,
        i.totalMinor === null ? null : formatMoney(i.totalMinor, i.currency, { decimals: 'auto' }),
      ),
      href: `/app/invoices/${i.id}`,
    })),
    ...r.organizations.map((o) => ({
      group: 'organizations' as const,
      id: o.id,
      title: o.name,
      detail: KIND[o.kind] ?? o.kind,
      href: o.roles.includes('customer') || o.kind === 'customer' ? `/app/customers/${o.id}` : null,
    })),
    ...r.messages.map((m) => ({
      group: 'messages' as const,
      id: m.id,
      title: m.subject ?? (m.channel === 'whatsapp' ? 'WhatsApp message' : '(no subject)'),
      detail: join(m.fromName ?? m.fromAddress, m.channel === 'whatsapp' ? 'WhatsApp' : null),
      href: `/app/inbox/${m.id}`,
    })),
  ];
}
