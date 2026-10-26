import { PageHead } from '@marsa/ui';
import type { ReactNode } from 'react';
import { AppScreen } from '../../_shell/screen';

// Rules and settings (02 §2.11, Settings mockup): the section nav on the left, the section on the right.
// On a phone the nav is the More screen's list and each section opens on its own.

export type SettingsSection =
  'pricing' | 'rate-sheets' | 'local-charges' | 'invoices' | 'knowledge' | 'brief' | 'connections' | 'team';

const SECTIONS: Array<{ key: SettingsSection; label: string; href: string }> = [
  { key: 'pricing', label: 'Pricing and margins', href: '/app/settings/pricing' },
  { key: 'rate-sheets', label: 'Rate sheets', href: '/app/settings/rate-sheets' },
  { key: 'local-charges', label: 'Local charges', href: '/app/settings/local-charges' },
  { key: 'invoices', label: 'Invoices and VAT', href: '/app/settings/invoices' },
  { key: 'knowledge', label: 'Knowledge', href: '/app/settings/knowledge' },
  { key: 'brief', label: 'Owner’s brief', href: '/app/settings/brief' },
  { key: 'connections', label: 'Connections', href: '/app/settings/connections' },
  { key: 'team', label: 'Team and access', href: '/app/settings/team' },
];

export function SettingsFrame({
  section,
  title,
  sub,
  actions,
  children,
}: {
  section: SettingsSection;
  title: string;
  sub: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <AppScreen
      active={null}
      mobile={{ title, subtitle: 'Rules and settings', back: { href: '/app/more', label: 'Back' } }}
      shared={
        <>
          <div className="st-head">
            <PageHead eyebrow="Rules and settings" title={title} sub={sub} actions={actions} />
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
