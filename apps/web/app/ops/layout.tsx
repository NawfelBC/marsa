import { AppPage, Avatar, Brand, Button, Chip, SearchInput, TopBar } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { demoAdminRepo } from '@marsa/db';
import { env } from '@/lib/server';
import { signOutAction } from '../login/actions';
import { OpsNav } from './_components/ops-nav';
import { TenantSwitcher } from './_components/tenant-switcher';
import { opsContext } from './_lib/context';
import { setOpsTenantAction } from './actions';

// The operator console (02 §2.17, 07 §4, 08 §11): the same kit, denser, with a muted label so it is
// never mistaken for a client's app. Operators only; everyone else gets a 404.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: { default: 'Operator console', template: '%s · Marsa operator' },
  robots: { index: false },
};

const ENV_LABEL = { production: 'PROD', demo: 'DEMO', development: 'DEV', test: 'TEST' } as const;

export default async function OpsLayout({ children }: { children: ReactNode }) {
  const { operator, op, tenants, tenantId } = await opsContext();
  const e = env();
  // The operator's reminder that demos answer from recordings (09 §3.5); never shown to clients.
  const offline = e.AI_OFFLINE_MODE || (await demoAdminRepo.offlineDemoTenants(op)).length > 0;
  return (
    <AppPage>
      <TopBar
        brand={
          <span className="m-cluster" style={{ gap: 12 }}>
            <Brand href="/ops" />
            <Chip tone="muted">Marsa operator</Chip>
            <Chip tone={e.APP_ENV === 'production' ? 'crit' : 'info'}>{ENV_LABEL[e.APP_ENV]}</Chip>
            {offline ? <Chip tone="muted">Offline demo mode</Chip> : null}
          </span>
        }
        nav={<OpsNav />}
        tools={
          <>
            <form action="/ops/search" role="search">
              <SearchInput
                name="q"
                label="Search traces, refs, quotes, invoices, emails"
                placeholder="MR-7K2Q-9XH4, KCS-10318, Q-1194, email"
              />
            </form>
            <TenantSwitcher tenants={tenants} value={tenantId} action={setOpsTenantAction} />
            <Avatar initials={operator.initials} name={operator.name} />
            <form action={signOutAction}>
              <Button type="submit" variant="ghost">
                Sign out
              </Button>
            </form>
          </>
        }
      />
      <main className="m-stack" style={{ gap: 20 }}>
        {children}
      </main>
      <footer className="m-sub" style={{ marginTop: 32, fontSize: 12 }}>
        {/* Inlined at build time (next.config.ts), like the health endpoint. */}
        Marsa {process.env.MARSA_VERSION ?? '0.0.0'} · {(process.env.MARSA_COMMIT ?? 'unknown').slice(0, 7)}
      </footer>
    </AppPage>
  );
}
