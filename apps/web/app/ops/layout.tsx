import { demoAdminRepo } from '@marsa/db';
import { AppShell, Badge, Logo } from '@marsa/ui';
import { Search } from 'lucide-react';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { env } from '@/lib/server';
import { requestTheme } from '@/lib/theme';
import { OpsAccount } from './_components/ops-account';
import { OpsNav } from './_components/ops-nav';
import { TenantSwitcher } from './_components/tenant-switcher';
import { opsContext } from './_lib/context';
import { setOpsTenantAction } from './actions';

// The operator console (02 §2.17, 07 §4, design/screens/Ops): the same kit, denser, under its own "Marsa
// Ops" sidebar so it is never mistaken for a client's app. Operators only; everyone else gets a 404.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: { default: 'Operator console', template: '%s · Marsa operator' },
  robots: { index: false },
};

const ENV_LABEL = { production: 'PROD', demo: 'DEMO', development: 'DEV', test: 'TEST' } as const;

export default async function OpsLayout({ children }: { children: ReactNode }) {
  const [{ operator, op, tenants, tenantId }, theme] = await Promise.all([opsContext(), requestTheme()]);
  const e = env();
  // The operator's reminder that demos answer from recordings (09 §3.5); never shown to clients.
  const offline = e.AI_OFFLINE_MODE || (await demoAdminRepo.offlineDemoTenants(op)).length > 0;
  return (
    <AppShell
      variant="ops"
      sidebar={
        <>
          <div className="ops-brand">
            <Logo size={17} />
            <span className="ops-brand-sub">Ops</span>
            {/* Which environment this console drives: production stands out. */}
            <Badge tone={e.APP_ENV === 'production' ? 'crit' : 'muted'}>{ENV_LABEL[e.APP_ENV]}</Badge>
          </div>
          <form action="/ops/search" role="search" className="field sm">
            <Search size={14} strokeWidth={1.8} aria-hidden />
            <input
              type="search"
              name="q"
              aria-label="Search traces, refs, quotes, invoices, emails"
              placeholder="Trace, ref, quote, email"
            />
          </form>
          <TenantSwitcher tenants={tenants} value={tenantId} action={setOpsTenantAction} />
          <OpsNav tenantCount={tenants.length} />
          <div className="side-foot">
            {offline ? <span className="badge b-muted ops-offline">Offline demo mode</span> : null}
            {/* Inlined at build time (next.config.ts), like the health endpoint. */}
            <span className="meta ops-version">
              Marsa {process.env.MARSA_VERSION ?? '0.0.0'} ·{' '}
              {(process.env.MARSA_COMMIT ?? 'unknown').slice(0, 7)}
            </span>
            <OpsAccount initials={operator.initials} name={operator.name} theme={theme} />
          </div>
        </>
      }
    >
      {children}
    </AppShell>
  );
}
