// The 13 crew roles (01-product §5, 02-features §1.2, icons from 08-design-system §5).
// The single place that maps a role to its title, department, package and icon.

export const CREW_ROLE_KEYS = [
  'operations_coordinator',
  'documentation_officer',
  'shipment_controller',
  'accounts_payable_officer',
  'chief_of_staff',
  'pricing_officer',
  'procurement_officer',
  'sales_coordinator',
  'customer_service_officer',
  'cost_controller',
  'credit_controller',
  'tender_analyst',
  'knowledge_officer',
] as const;
export type CrewRoleKey = (typeof CREW_ROLE_KEYS)[number];

export const PACKAGES = ['core', 'growth', 'full'] as const;
export type Package = (typeof PACKAGES)[number];

export type CrewDepartment = 'operations' | 'sales' | 'finance' | 'management';

/** Icon names from lucide-react; `packages/ui` maps them to components. */
export type CrewIcon =
  | 'Inbox'
  | 'FileText'
  | 'Send'
  | 'Receipt'
  | 'Briefcase'
  | 'Tag'
  | 'ArrowLeftRight'
  | 'Repeat'
  | 'MessageCircle'
  | 'DollarSign'
  | 'CalendarClock'
  | 'Table'
  | 'BookOpen';

export interface CrewRole {
  key: CrewRoleKey;
  title: string;
  department: CrewDepartment;
  /** The smallest package that includes this role. */
  package: Package;
  icon: CrewIcon;
  /** Always "assists …": crew members never replace people (D31). */
  assists: string;
  job: string;
  /** A short phrase for the Crew page's cards ("finds costs never billed to customers"). */
  pitch: string;
}

export const CREW: Record<CrewRoleKey, CrewRole> = {
  operations_coordinator: {
    key: 'operations_coordinator',
    title: 'Operations Coordinator',
    department: 'operations',
    package: 'core',
    icon: 'Inbox',
    assists: 'assists your operations team',
    job: 'Links every email and attachment to the right shipment and sorts it',
    pitch: 'links every email to the right shipment',
  },
  documentation_officer: {
    key: 'documentation_officer',
    title: 'Documentation Officer',
    department: 'operations',
    package: 'core',
    icon: 'FileText',
    assists: 'assists your documentation team',
    job: 'Reads shipping documents and catches mismatches before filing',
    pitch: 'checks shipping documents before filing',
  },
  shipment_controller: {
    key: 'shipment_controller',
    title: 'Shipment Controller',
    department: 'operations',
    package: 'core',
    icon: 'Send',
    assists: 'assists your operations team',
    job: 'Knows which documents each shipment still needs and drafts the chasers',
    pitch: 'chases the documents each shipment still needs',
  },
  accounts_payable_officer: {
    key: 'accounts_payable_officer',
    title: 'Accounts Payable Officer',
    department: 'finance',
    package: 'core',
    icon: 'Receipt',
    assists: 'assists your accounts team',
    job: 'Reads and checks supplier invoices, then posts them after approval',
    pitch: 'checks every supplier invoice line by line',
  },
  chief_of_staff: {
    key: 'chief_of_staff',
    title: 'Chief of Staff',
    department: 'management',
    package: 'core',
    icon: 'Briefcase',
    assists: 'assists the owner with a daily brief',
    job: 'Morning WhatsApp brief for the owner and the weekly results report',
    pitch: 'briefs the owner every morning',
  },
  pricing_officer: {
    key: 'pricing_officer',
    title: 'Pricing Officer',
    department: 'sales',
    package: 'growth',
    icon: 'Tag',
    assists: 'assists your pricing team',
    job: 'Turns quote requests into priced draft replies from your own rates',
    pitch: 'drafts priced quotes from your own rates',
  },
  procurement_officer: {
    key: 'procurement_officer',
    title: 'Procurement Officer',
    department: 'sales',
    package: 'growth',
    icon: 'ArrowLeftRight',
    assists: 'assists your pricing team',
    job: 'Requests and compares prices from overseas partners when no rate exists',
    pitch: 'gets partner rates when you have none',
  },
  sales_coordinator: {
    key: 'sales_coordinator',
    title: 'Sales Coordinator',
    department: 'sales',
    package: 'growth',
    icon: 'Repeat',
    assists: 'assists your sales team',
    job: 'Follows up open quotes and quiet customers',
    pitch: 'follows up open quotes and quiet customers',
  },
  customer_service_officer: {
    key: 'customer_service_officer',
    title: 'Customer Service Officer',
    department: 'sales',
    package: 'growth',
    icon: 'MessageCircle',
    assists: 'assists your customer service team on WhatsApp',
    job: 'WhatsApp assistant for your customers, within strict limits',
    pitch: 'answers your customers on WhatsApp',
  },
  cost_controller: {
    key: 'cost_controller',
    title: 'Cost Controller',
    department: 'finance',
    package: 'full',
    icon: 'DollarSign',
    assists: 'assists your accounts team with costs never billed',
    job: 'Finds costs never billed to customers and shipments below the margin floor',
    pitch: 'finds costs never billed to customers',
  },
  credit_controller: {
    key: 'credit_controller',
    title: 'Credit Controller',
    department: 'finance',
    package: 'full',
    icon: 'CalendarClock',
    assists: 'assists your accounts team with overdue invoices',
    job: 'Polite reminders for overdue customer invoices',
    pitch: 'reminds customers about overdue invoices',
  },
  tender_analyst: {
    key: 'tender_analyst',
    title: 'Tender Analyst',
    department: 'sales',
    package: 'full',
    icon: 'Table',
    assists: 'assists your pricing team with large tenders',
    job: 'Prices large Excel tenders with hundreds of routes and flags gaps',
    pitch: 'prices big Excel tenders in hours',
  },
  knowledge_officer: {
    key: 'knowledge_officer',
    title: 'Knowledge Officer',
    department: 'operations',
    package: 'full',
    icon: 'BookOpen',
    assists: 'assists your team with process questions',
    job: 'Answers staff process questions from company know-how, with sources',
    pitch: 'answers staff process questions',
  },
};

const PACKAGE_RANK: Record<Package, number> = { core: 0, growth: 1, full: 2 };

/** Whether a tenant on `tenantPackage` may hire `role` (Core ⊂ Growth ⊂ Full). */
export function isRoleInPackage(role: CrewRoleKey, tenantPackage: Package): boolean {
  return PACKAGE_RANK[CREW[role].package] <= PACKAGE_RANK[tenantPackage];
}

export function rolesInPackage(tenantPackage: Package): CrewRoleKey[] {
  return CREW_ROLE_KEYS.filter((key) => isRoleInPackage(key, tenantPackage));
}

/**
 * Crew members that work on a schedule (the morning brief, weekly reports) rather than continuously.
 * They count as hired but not in "all crew members working" (B35).
 */
export const SCHEDULED_ROLES: readonly CrewRoleKey[] = ['chief_of_staff'];
