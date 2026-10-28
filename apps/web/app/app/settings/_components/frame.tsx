import { PageHead } from '@marsa/ui/legacy';
import type { ReactNode } from 'react';
import { AppScreen } from '../../_shell/screen';

// Rules and settings (02 §2.11, Settings mockup): the section nav on the left, the section on the right.
// On a phone the nav is the More screen's list and each section opens on its own.

export type SettingsSection =
  | 'setup'
  | 'pricing'
  | 'rate-sheets'
  | 'local-charges'
  | 'approvals'
  | 'invoices'
  | 'documents'
  | 'brief'
  | 'connections'
  | 'email'
  | 'team'
  | 'crew'
  | 'knowledge'
  | 'data';

export const SECTIONS: Array<{ key: SettingsSection; label: string; href: string; desc: string }> = [
  { key: 'setup', label: 'Setup', href: '/app/settings/setup', desc: 'The steps to go live' },
  {
    key: 'pricing',
    label: 'Pricing and margins',
    href: '/app/settings/pricing',
    desc: 'Margins, rounding, quote validity',
  },
  {
    key: 'rate-sheets',
    label: 'Rate sheets',
    href: '/app/settings/rate-sheets',
    desc: 'Your carriers’ prices',
  },
  {
    key: 'local-charges',
    label: 'Local charges',
    href: '/app/settings/local-charges',
    desc: 'Charges at the UAE end',
  },
  {
    key: 'approvals',
    label: 'Approvals',
    href: '/app/settings/approvals',
    desc: 'What needs a person, and limits',
  },
  {
    key: 'invoices',
    label: 'Invoices and VAT',
    href: '/app/settings/invoices',
    desc: 'Supplier invoice checks and VAT',
  },
  {
    key: 'documents',
    label: 'Documents',
    href: '/app/settings/documents',
    desc: 'Tolerances and document checklists',
  },
  { key: 'brief', label: 'Owner’s brief', href: '/app/settings/brief', desc: 'The owner’s morning WhatsApp' },
  {
    key: 'connections',
    label: 'Connections',
    href: '/app/settings/connections',
    desc: 'Mailboxes, WhatsApp, accounting',
  },
  { key: 'email', label: 'Email', href: '/app/settings/email', desc: 'Your forwarding address' },
  {
    key: 'team',
    label: 'Team and access',
    href: '/app/settings/team',
    desc: 'People, roles and approval limits',
  },
  { key: 'crew', label: 'Crew', href: '/app/settings/crew', desc: 'Every crew member and its mode' },
  {
    key: 'knowledge',
    label: 'Knowledge',
    href: '/app/settings/knowledge',
    desc: 'The know-how the crew answers from',
  },
  {
    key: 'data',
    label: 'Data and security',
    href: '/app/settings/data',
    desc: 'Data location, retention, audit log',
  },
];

export function SettingsFrame({
  section,
  title,
  sub,
  actions,
  parent,
  children,
}: {
  section: SettingsSection;
  title: string;
  sub: string;
  actions?: ReactNode;
  /** A page inside a section (one knowledge source): the eyebrow and the phone's back go to the section. */
  parent?: { href: string; label: string };
  children: ReactNode;
}) {
  return (
    <AppScreen
      active={null}
      settings
      mobile={{
        title,
        subtitle: parent?.label ?? 'Rules and settings',
        back: parent ?? { href: '/app/more', label: 'Back' },
      }}
      shared={
        <>
          <div className="st-head">
            <PageHead
              eyebrow={
                parent ? (
                  <a href={parent.href} className="qp-plain">
                    {parent.label}
                  </a>
                ) : (
                  'Rules and settings'
                )
              }
              title={title}
              sub={sub}
              actions={actions}
            />
          </div>
          <div className="st-layout">
            <nav aria-label="Settings sections" className="m-card st-nav">
              {SECTIONS.map((s) => (
                <a
                  key={s.key}
                  href={s.href}
                  className={s.key === section ? 'm-pill is-on' : 'm-pill'}
                  aria-current={s.key === section ? 'page' : undefined}
                >
                  {s.label}
                </a>
              ))}
            </nav>
            <div className="st-main">{children}</div>
          </div>
        </>
      }
    />
  );
}
