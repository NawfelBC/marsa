import { ROLE_LABELS } from '@marsa/core/roles';
import { localDateString } from '@marsa/core/time';
import { pricingRepo, tenantsRepo } from '@marsa/db';
import { Avatar, Cell } from '@marsa/ui';
import { ChevronRight } from 'lucide-react';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { requireAppUser } from '@/lib/session';
import { requestTheme } from '@/lib/theme';
import { shellData } from '../_shell/data';
import { AppScreen } from '../_shell/screen';
import { ThemeSwitch } from '../_shell/sidebar';
import {
  SECTION_GROUPS,
  visibleSections,
  type SectionGroup,
  type SettingsSection,
} from './_components/frame';
import { DesktopReplace } from '../_components/desktop-replace';
import { connectedServices, expiringNote } from './_lib/index-values';

export const metadata: Metadata = { title: 'Settings' };

/**
 * Every settings section (design/screens/PhoneSettings): the profile, the Light/Dark switch, then the
 * sections by group with a value where one says something. It is the phone's way in, where the section
 * list is hidden; on a computer the same list sits beside the sidebar.
 */
export default async function SettingsIndex() {
  await requireAppUser('/app/settings');
  const [shell, theme] = await Promise.all([shellData(), requestTheme()]);
  const { user, scope, tenant, rules, now } = shell;
  const [sheets, connections] = await Promise.all([
    pricingRepo.listRateSheets(scope),
    tenantsRepo.listConnections(scope),
  ]);
  const connected = connectedServices(connections);
  const expiring = expiringNote(sheets, localDateString(now, tenant.timezone));
  const values: Partial<Record<SettingsSection, ReactNode>> = {
    connections: connected > 0 ? `${connected} connected` : 'None yet',
    'rate-sheets': expiring ? <span className="warn">{expiring}</span> : undefined,
    pricing: <span className="num">{rules.pricing.defaultMarkupPercent}% default margin</span>,
  };
  const sections = visibleSections(shell);
  const groups = (Object.keys(SECTION_GROUPS) as SectionGroup[])
    .map((g) => ({ key: g, label: SECTION_GROUPS[g], items: sections.filter((s) => s.group === g) }))
    .filter((g) => g.items.length > 0);

  const content = (
    <div className="set-index">
      <DesktopReplace href="/app/settings/profile" />
      {/* The desktop header every page has; the phone names the page in its top bar. */}
      <header className="list-title set-index-head">
        <h1 className="h1">Settings</h1>
        <span className="meta">
          Change rules here, no code. Every change is logged and applies to the next task.
        </span>
      </header>
      <a href="/app/settings/profile" className="group more-me">
        <span aria-hidden="true">
          <Avatar initials={user.initials} className="more-avatar" />
        </span>
        <span className="more-me-main">
          <span className="more-name">Your profile</span>
          <span className="meta">
            {user.name} · {ROLE_LABELS[user.role]}
          </span>
        </span>
        <ChevronRight size={16} strokeWidth={1.8} aria-hidden="true" className="chev" />
      </a>

      <section className="group more-look" aria-labelledby="set-appearance">
        <span id="set-appearance" className="more-look-h">
          Appearance
        </span>
        <ThemeSwitch initial={theme} variant="segmented" />
      </section>

      {groups.map((g) => (
        <nav key={g.key} className="set-index-group" aria-label={g.label}>
          <span className="gl" aria-hidden="true">
            {g.label}
          </span>
          <div className="group">
            {g.items.map((s) => (
              <Cell key={s.key} href={s.href} label={s.label} value={values[s.key]} />
            ))}
          </div>
        </nav>
      ))}
    </div>
  );

  return (
    <AppScreen
      active={null}
      settings
      shared={content}
      mobile={{ title: 'Settings', back: { href: '/app/more', label: 'Back to More' } }}
    />
  );
}
