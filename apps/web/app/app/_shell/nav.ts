import type { Package } from '@marsa/core/crew';
import { isRoleInPackage } from '@marsa/core/crew';

export type NavKey =
  | 'home'
  | 'approvals'
  | 'shipments'
  | 'quotes'
  | 'tenders'
  | 'ask'
  | 'invoices'
  | 'crew'
  | 'reports'
  | 'more';

interface NavEntry {
  key: Exclude<NavKey, 'more'>;
  label: string;
  href: string;
  /** The module's crew member; the pill hides when the package lacks it (02 §2.3). */
  needs?: Parameters<typeof isRoleInPackage>[0];
}

const ENTRIES: NavEntry[] = [
  { key: 'home', label: 'Mission Control', href: '/app' },
  { key: 'approvals', label: 'Approvals', href: '/app/approvals' },
  { key: 'shipments', label: 'Shipments', href: '/app/shipments' },
  { key: 'quotes', label: 'Quotes', href: '/app/quotes', needs: 'pricing_officer' },
  // The Full package's Tender Analyst (02 §3.12): absent from the Growth mockups' bar.
  { key: 'tenders', label: 'Tenders', href: '/app/tenders', needs: 'tender_analyst' },
  { key: 'ask', label: 'Ask', href: '/app/ask', needs: 'knowledge_officer' },
  { key: 'invoices', label: 'Invoices', href: '/app/invoices' },
  { key: 'crew', label: 'Crew', href: '/app/crew' },
  { key: 'reports', label: 'Reports', href: '/app/reports' },
];

export function navEntries(tenantPackage: Package): NavEntry[] {
  return ENTRIES.filter((e) => !e.needs || isRoleInPackage(e.needs, tenantPackage));
}
