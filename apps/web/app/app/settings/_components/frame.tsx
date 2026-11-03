import { isRoleInPackage } from '@marsa/core/crew';
import { canManageTeam } from '@marsa/core/roles';
import { ChevronLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ShellData } from '../../_shell/data';
import { shellData } from '../../_shell/data';
import { AppScreen } from '../../_shell/screen';
import { SaveActions, SaveProvider } from './save-bar';

// Settings (02 §2.11, design/screens/Settings): the header with the section's Save, the section list inside
// the main panel and the section's form. On a phone the list is /app/settings (PhoneSettings) and each
// section opens on its own, its Save pinned to the bottom.

export type SettingsSection =
  | 'profile'
  | 'team'
  | 'connections'
  | 'rate-sheets'
  | 'pricing'
  | 'local-charges'
  | 'partners'
  | 'approvals'
  | 'invoices'
  | 'documents'
  | 'tracking'
  | 'brief'
  | 'email'
  | 'crew'
  | 'knowledge'
  | 'data'
  | 'audit'
  | 'setup';

export type SectionGroup = 'company' | 'pricing' | 'work' | 'records';

export const SECTION_GROUPS: Record<SectionGroup, string> = {
  company: 'Company',
  pricing: 'Pricing and approvals',
  work: 'Checks and crew',
  records: 'Data and records',
};

export interface SectionEntry {
  key: SettingsSection;
  label: string;
  href: string;
  group: SectionGroup | null;
  /** One plain line under the page title: what this page is for. */
  description: string;
}

// The design's order first (Profile … Approval limits), then the sections it does not show, Onboarding last.
export const SECTIONS: SectionEntry[] = [
  {
    key: 'profile',
    label: 'Profile',
    href: '/app/settings/profile',
    group: null,
    description: 'Your details and what you can access.',
  },
  {
    key: 'team',
    label: 'Team',
    href: '/app/settings/team',
    group: 'company',
    description: 'Who can sign in, their role and how much they can approve.',
  },
  {
    key: 'connections',
    label: 'Connections',
    href: '/app/settings/connections',
    group: 'company',
    description: 'Your mailboxes, WhatsApp, accounting and TMS.',
  },
  {
    key: 'rate-sheets',
    label: 'Rate sheets',
    href: '/app/settings/rate-sheets',
    group: 'pricing',
    description: 'The carrier and partner prices the Pricing Officer quotes from.',
  },
  {
    key: 'pricing',
    label: 'Pricing rules',
    href: '/app/settings/pricing',
    group: 'pricing',
    description: 'Margins, how quotes read and what needs a person.',
  },
  {
    key: 'local-charges',
    label: 'Local charges',
    href: '/app/settings/local-charges',
    group: 'pricing',
    description: 'The charges quotes add at each port and airport.',
  },
  {
    key: 'partners',
    label: 'Partners',
    href: '/app/settings/partners',
    group: 'pricing',
    description: 'The agents abroad the Procurement Officer asks for rates.',
  },
  {
    key: 'approvals',
    label: 'Approval limits',
    href: '/app/settings/approvals',
    group: 'pricing',
    description: 'How much each person can approve on their own.',
  },
  {
    key: 'invoices',
    label: 'Invoices and VAT',
    href: '/app/settings/invoices',
    group: 'work',
    description: 'VAT, exchange rates and the charge codes for your accounting.',
  },
  {
    key: 'documents',
    label: 'Documents',
    href: '/app/settings/documents',
    group: 'work',
    description: 'The documents each shipment needs and how they are checked.',
  },
  {
    key: 'tracking',
    label: 'Tracking',
    href: '/app/settings/tracking',
    group: 'work',
    description: 'Where shipment updates come from and when customers hear.',
  },
  {
    key: 'brief',
    label: 'Owner’s brief',
    href: '/app/settings/brief',
    group: 'work',
    description: 'The owner’s morning summary: when it goes out and to whom.',
  },
  {
    key: 'email',
    label: 'Email',
    href: '/app/settings/email',
    group: 'company',
    description: 'The address your team forwards email to, and who may forward.',
  },
  {
    key: 'crew',
    label: 'Crew',
    href: '/app/settings/crew',
    group: 'work',
    description: 'What each crew member does on its own and its instructions.',
  },
  {
    key: 'knowledge',
    label: 'Knowledge',
    href: '/app/settings/knowledge',
    group: 'work',
    description: 'The procedures and customer rules Ask answers from.',
  },
  {
    key: 'data',
    label: 'Data and security',
    href: '/app/settings/data',
    group: 'records',
    description: 'How long records are kept and how to export them.',
  },
  {
    key: 'audit',
    label: 'Audit log',
    href: '/app/settings/audit',
    group: 'records',
    description: 'Every change and decision, with who made it and when.',
  },
  {
    key: 'setup',
    label: 'Onboarding',
    href: '/app/settings/setup',
    group: 'company',
    description: 'The steps left before your crew runs on its own.',
  },
];

/** The sections this person can open: Team for the owner, the audit log for managers, Knowledge in its package. */
export function visibleSections({ user, tenant }: Pick<ShellData, 'user' | 'tenant'>): SectionEntry[] {
  return SECTIONS.filter((s) => {
    if (s.key === 'team') return canManageTeam(user);
    if (s.key === 'audit') return user.role === 'owner' || user.role === 'manager' || user.operator !== null;
    if (s.key === 'knowledge') return isRoleInPackage('knowledge_officer', tenant.package);
    return true;
  });
}

export async function SettingsFrame({
  section,
  actions,
  parent,
  title,
  children,
}: {
  section: SettingsSection;
  /** The section's own header actions ("Invite someone"), before the Save. */
  actions?: ReactNode;
  /** A page inside a section (one knowledge source): a link back above the content, the phone's back. */
  parent?: { href: string; label: string };
  /** The phone's title when it is not the section's name (a page inside a section). */
  title?: string;
  children: ReactNode;
}) {
  const shell = await shellData();
  const sections = visibleSections(shell);
  const entry = SECTIONS.find((s) => s.key === section)!;
  const phoneTitle = title ?? (section === 'profile' ? 'Your profile' : entry.label);
  return (
    <AppScreen
      active={null}
      settings
      mainClassName="flush set"
      mobile={{ title: phoneTitle, back: parent ?? { href: '/app/settings', label: 'Settings' } }}
      shared={
        <SaveProvider>
          <header className="set-head">
            <div className="set-head-text">
              {/* The page is named by its section (AUDIT: every sub-page used to say "Settings"). */}
              <span className="set-eyebrow">Settings</span>
              <h1>{phoneTitle}</h1>
              <span className="meta">{entry.description}</span>
            </div>
            <div className="set-head-actions">
              {actions}
              <SaveActions />
            </div>
          </header>
          <div className="set-body">
            <nav className="snav" aria-label="Settings sections">
              {sections.map((s) => (
                <a
                  key={s.key}
                  href={s.href}
                  className={s.key === section ? 'on' : undefined}
                  aria-current={s.key === section ? 'page' : undefined}
                >
                  {s.label}
                </a>
              ))}
            </nav>
            <div className="set-main">
              {parent ? (
                <a href={parent.href} className="set-parent">
                  <ChevronLeft size={15} strokeWidth={1.8} aria-hidden="true" />
                  {parent.label}
                </a>
              ) : null}
              {children}
            </div>
          </div>
        </SaveProvider>
      }
    />
  );
}
