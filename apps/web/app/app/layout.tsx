import { AppPage, Avatar, Brand, Button, SettingsButton, TopBar } from '@marsa/ui';
import type { ReactNode } from 'react';
import { canManageTeam } from '@marsa/core/roles';
import { requireAppUser } from '@/lib/session';
import { ImpersonationBanner } from '../_components/impersonation-banner';
import { signOutAction } from '../login/actions';

// Authenticated client app. M1 renders a minimal frame; the full desktop top bar, pill navigation and
// phone tab bar arrive with the app shell in M2.
export const dynamic = 'force-dynamic';

export default async function ClientAppLayout({ children }: { children: ReactNode }) {
  const { user } = await requireAppUser('/app');
  return (
    <>
      {user.operator ? <ImpersonationBanner userName={user.name} tenantName={user.tenantName} /> : null}
      <AppPage>
        <TopBar
          brand={<Brand href="/app" />}
          tools={
            <>
              {canManageTeam(user) ? <SettingsButton href="/app/settings/team" /> : null}
              <Avatar initials={user.initials} name={user.name} />
              <form action={signOutAction}>
                <Button type="submit" variant="ghost">
                  Sign out
                </Button>
              </form>
            </>
          }
        />
        {children}
      </AppPage>
    </>
  );
}
