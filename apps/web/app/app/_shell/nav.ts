import type { Package } from '@marsa/core/crew';
import { isRoleInPackage } from '@marsa/core/crew';

export type NavKey =
  | 'home'
  | 'approvals'
  | 'inbox'
  | 'shipments'
  | 'map'
  | 'quotes'
  | 'tenders'
  | 'invoices'
  | 'customers'
  | 'live'
  | 'crew'
  | 'results'
  | 'ask'
  | 'reports'
  | 'settings'
  | 'more';

/** The sidebar's groups (design/screens/Main): the day's work, the records, the crew. */
export type NavGroupKey = 'main' | 'work' | 'crew';

export interface NavEntry {
  key: Exclude<NavKey, 'settings' | 'more'>;
  label: string;
  href: string;
  group: NavGroupKey;
  /** The module's crew member; the entry hides when the package lacks it (02 §2.3). */
  needs?: Parameters<typeof isRoleInPackage>[0];
}

const ENTRIES: NavEntry[] = [
  { key: 'home', label: 'Home', href: '/app', group: 'main' },
  { key: 'approvals', label: 'Approvals', href: '/app/approvals', group: 'main' },
  { key: 'inbox', label: 'Inbox', href: '/app/inbox', group: 'main' },
  { key: 'shipments', label: 'Shipments', href: '/app/shipments', group: 'work' },
  { key: 'map', label: 'Map', href: '/app/map', group: 'work' },
  { key: 'quotes', label: 'Quotes', href: '/app/quotes', group: 'work', needs: 'pricing_officer' },
  // The Full package's Tender Analyst (02 §3.12).
  { key: 'tenders', label: 'Tenders', href: '/app/tenders', group: 'work', needs: 'tender_analyst' },
  { key: 'invoices', label: 'Invoices', href: '/app/invoices', group: 'work' },
  { key: 'customers', label: 'Customers', href: '/app/customers', group: 'work' },
  // FEATURES-WOW: Live first (a pulse while any crew member works), then Crew, Results and Reports.
  { key: 'live', label: 'Live', href: '/app/live', group: 'crew' },
  { key: 'crew', label: 'Crew', href: '/app/crew', group: 'crew' },
  { key: 'results', label: 'Results', href: '/app/results', group: 'crew' },
  { key: 'ask', label: 'Ask', href: '/app/ask', group: 'crew', needs: 'knowledge_officer' },
  { key: 'reports', label: 'Reports', href: '/app/reports', group: 'crew' },
];

export function navEntries(tenantPackage: Package): NavEntry[] {
  return ENTRIES.filter((e) => !e.needs || isRoleInPackage(e.needs, tenantPackage));
}
