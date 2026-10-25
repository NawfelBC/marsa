import { AppPage, Avatar, Brand, Button, Chip, TopBar } from '@marsa/ui';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { requireOperator } from '@/lib/session';
import { signOutAction } from '../login/actions';

// The operator console (02 §2.17, 08 §11): the same kit, denser, with a muted label so it is never
// mistaken for a client's app. Operators only; everyone else gets a 404.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: { default: 'Operator console', template: '%s · Marsa operator' },
  robots: { index: false },
};

export default async function OpsLayout({ children }: { children: ReactNode }) {
  const operator = await requireOperator();
  return (
    <AppPage>
      <TopBar
        brand={
          <span className="m-cluster" style={{ gap: 12 }}>
            <Brand href="/ops" />
            <Chip tone="muted">Marsa operator</Chip>
          </span>
        }
        nav={
          <nav className="m-pillnav" aria-label="Operator">
            <a className="m-pill" href="/ops/tenants">
              Tenants
            </a>
          </nav>
        }
        tools={
          <>
            <Avatar initials={operator.initials} name={operator.name} />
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
  );
}
