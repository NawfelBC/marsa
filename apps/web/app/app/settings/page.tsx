import { isRoleInPackage } from '@marsa/core/crew';
import { tenantsRepo } from '@marsa/db';
import { Card } from '@marsa/ui/legacy';
import { ChevronRight } from 'lucide-react';
import type { Metadata } from 'next';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../_shell/screen';
import { SECTIONS } from './_components/frame';

export const metadata: Metadata = { title: 'Rules and settings' };

/** Every settings section (the phone's way in, where the section nav is hidden; 02 §2.11). */
export default async function SettingsIndex() {
  const { scope } = await requireAppUser('/app/settings');
  const tenant = await tenantsRepo.getTenant(scope);
  const sections = SECTIONS.filter(
    (s) => s.key !== 'knowledge' || isRoleInPackage('knowledge_officer', tenant.package),
  );
  return (
    <AppScreen
      active={null}
      mobile={{
        title: 'Rules and settings',
        subtitle: tenant.name,
        back: { href: '/app/more', label: 'Back' },
      }}
      shared={
        <>
          <div className="st-head">
            <div className="m-stack" style={{ gap: 6 }}>
              <span className="m-eyebrow">Rules and settings</span>
              <h1 className="m-h1">How your crew works</h1>
              <p className="m-sub">
                Change rules here, no code. Every change is logged and applies to the next task.
              </p>
            </div>
          </div>
          <nav aria-label="Settings sections">
            <Card style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {sections.map((s) => (
                <a
                  key={s.key}
                  href={s.href}
                  className="m-row"
                  style={{ color: 'var(--text)', textDecoration: 'none' }}
                >
                  <span className="m-row-main">
                    <span className="m-title" style={{ fontSize: 14 }}>
                      {s.label}
                    </span>
                    <span className="m-desc">{s.desc}</span>
                  </span>
                  <ChevronRight size={16} strokeWidth={2} aria-hidden="true" />
                </a>
              ))}
            </Card>
          </nav>
        </>
      }
    />
  );
}
