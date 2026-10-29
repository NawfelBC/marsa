import { formatMoney } from '@marsa/core/format';
import type { Mode, QuoteStatus, SupplierInvoiceStatus } from '@marsa/core/enums';
import { modeLabel, routeLabel } from '@marsa/core/shipments';
import type { Tone } from '@marsa/ui';
import { dotTone } from '../../_components/tones';
import { STATUS_LINE } from '../../invoices/_lib/view';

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
  /** Where it stands, in the words its own list uses: a dot for shipments and invoices, plain for quotes. */
  status?: { label: string; tone: Tone; dot: boolean };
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
    status: string;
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

/** A quote's state in a word or two; the Quotes list's fuller line needs the whole pipeline card. */
const QUOTE_STATUS: Record<QuoteStatus, string> = {
  extracting: 'Being drafted',
  pricing: 'Being drafted',
  needs_rates: 'Waiting for partner rates',
  draft: 'Draft ready',
  pending_approval: 'Waiting for approval',
  sent: 'Sent',
  won: 'Won',
  lost: 'Lost',
  expired: 'Expired',
  cancelled: 'Cancelled',
};

export function searchItems(
  r: RawResults,
  options: {
    quotes: boolean;
    /** Shipment states by id (`shipmentViewsRepo.statesOf`); a shipment without one shows none. */
    shipmentStates?: Map<string, { label: string; tone: Tone }>;
  },
): SearchItem[] {
  return [
    ...r.shipments.map((s) => {
      const state = options.shipmentStates?.get(s.id);
      return {
        group: 'shipments' as const,
        id: s.id,
        title: s.ref,
        detail: join(
          route(s.originName, s.destinationName),
          modeLabel(s.mode as Mode, [], null, 'compact'),
          s.customerName,
        ),
        href: `/app/shipments/${encodeURIComponent(s.ref)}`,
        ...(state ? { status: { label: state.label, tone: dotTone(state.tone), dot: true } } : {}),
      };
    }),
    // Quotes exist only with the Pricing Officer (the Quotes screen is hidden on Core).
    ...(options.quotes ? r.quotes : []).map((q) => ({
      group: 'quotes' as const,
      id: q.id,
      title: q.number,
      detail: join(route(q.originName, q.destinationName), q.customerName),
      href: `/app/quotes/${q.id}`,
      status: {
        label: QUOTE_STATUS[q.status as QuoteStatus] ?? q.status,
        tone: 'muted' as const,
        dot: false,
      },
    })),
    ...r.invoices.map((i) => {
      const line = STATUS_LINE[i.status as SupplierInvoiceStatus];
      return {
        group: 'invoices' as const,
        id: i.id,
        title: i.invoiceNumber ?? 'Invoice without a number',
        detail: join(
          i.supplierName,
          i.totalMinor === null ? null : formatMoney(i.totalMinor, i.currency, { decimals: 'auto' }),
        ),
        href: `/app/invoices/${i.id}`,
        ...(line ? { status: { label: line.text, tone: line.tone, dot: true } } : {}),
      };
    }),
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
