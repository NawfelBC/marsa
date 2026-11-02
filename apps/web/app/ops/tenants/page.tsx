import { DEFAULT_MONTHLY_AI_BUDGET_USD } from '@marsa/core/ops/alerts';
import { opsConsoleRepo, opsRepo } from '@marsa/db';
import { Badge, Button, DataTable, FilterMenu, Panel, SearchField, StatusDot } from '@marsa/ui';
import { Plus } from 'lucide-react';
import type { Metadata } from 'next';
import { OpsHead } from '../_components/ops-head';
import { opsContext, param, withParams, type SearchParams } from '../_lib/context';
import { opsAgo } from '../_lib/format';
import { healthWords } from '../_lib/health-words';
import { LEVEL_TONE, tenantCards, thresholds } from '../_lib/overview';

export const metadata: Metadata = { title: 'Tenants' };

// Every client of this deployment (02 §2.17, design/screens/OpsTenants): kind, package, crew, users, the
// approvals waiting, mail sync, connections, AI spend against the budget and health, with search and
// filters; and the way to set up a new one.

const PACKAGE_LABEL = { core: 'Core', growth: 'Growth', full: 'Full' } as const;
const HEALTH = { ok: 'Healthy', warn: 'Needs a look', bad: 'Problem' } as const;

export default async function TenantsPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { op, now } = await opsContext(sp);
  const [listed, rows] = await Promise.all([opsRepo.listTenantsForOps(op), opsConsoleRepo.overview(op, now)]);
  const cards = new Map(tenantCards(rows, now, thresholds()).map((c) => [c.row.id, c]));
  const q = param(sp, 'q')?.trim().toLowerCase() ?? '';
  const kind = param(sp, 'kind');
  const pkg = param(sp, 'package');
  const health = param(sp, 'health');
  const shown = listed
    .map((t) => ({ t, card: cards.get(t.id) ?? null }))
    .filter(
      ({ t, card }) =>
        (!q || t.name.toLowerCase().includes(q) || t.slug.includes(q)) &&
        (!kind || (kind === 'demo') === t.isDemo) &&
        (!pkg || t.package === pkg) &&
        (!health || card?.level === health),
    );
  const demos = listed.filter((t) => t.isDemo).length;
  const link = (changes: Record<string, string | undefined>) => withParams('/ops/tenants', sp, changes);
  const menu = (key: string, all: string, items: Array<[string, string]>) => [
    { label: all, href: link({ [key]: undefined }) },
    ...items.map(([value, label]) => ({
      label,
      href: link({ [key]: value }),
      active: param(sp, key) === value,
    })),
  ];

  return (
    <>
      <OpsHead
        title="Tenants"
        meta={`${listed.length} ${listed.length === 1 ? 'tenant' : 'tenants'} · ${demos} demo · ${listed.length - demos} ${listed.length - demos === 1 ? 'client' : 'clients'}`}
        actions={
          <>
            <form method="get" role="search" aria-label="Tenants" className="ops-search">
              {Object.entries(sp).map(([k, v]) =>
                k === 'q' || typeof v !== 'string' ? null : (
                  <input key={k} type="hidden" name={k} value={v} />
                ),
              )}
              <SearchField
                label="Search tenants"
                name="q"
                defaultValue={param(sp, 'q') ?? ''}
                placeholder="Name or short name"
              />
            </form>
            <Button href="/ops/tenants/new" variant="primary">
              <Plus size={14} aria-hidden />
              New tenant
            </Button>
          </>
        }
      />

      <div className="ops-filters">
        <FilterMenu
          label="Kind"
          size="sm"
          options={menu('kind', 'Any kind', [
            ['demo', 'Demo'],
            ['client', 'Client'],
          ])}
        />
        <FilterMenu
          label="Package"
          size="sm"
          options={menu('package', 'Any package', Object.entries(PACKAGE_LABEL))}
        />
        <FilterMenu label="Health" size="sm" options={menu('health', 'Any health', Object.entries(HEALTH))} />
      </div>

      <Panel>
        <DataTable
          caption="Tenants"
          rows={shown}
          rowKey={({ t }) => t.id}
          empty={
            listed.length === 0
              ? 'No tenants yet. Run the seed to create the demo tenant.'
              : 'No tenant matches.'
          }
          columns={[
            {
              key: 'name',
              header: 'Tenant',
              render: ({ t }) => (
                <a href={`/ops/tenants/${t.id}`} className="ops-two-line">
                  <span>{t.name}</span>
                  <span className="mono c-muted">{t.slug}</span>
                </a>
              ),
            },
            {
              key: 'kind',
              header: 'Kind',
              render: ({ t }) =>
                t.deletionScheduledAt ? (
                  <Badge tone="crit">Deleting</Badge>
                ) : t.isDemo ? (
                  <Badge tone="info">Demo</Badge>
                ) : (
                  <Badge tone="muted">Client</Badge>
                ),
            },
            { key: 'package', header: 'Package', render: ({ t }) => PACKAGE_LABEL[t.package] },
            {
              key: 'crew',
              header: 'Crew',
              render: ({ card }) => (card ? `${card.row.crewHired} hired` : '—'),
            },
            { key: 'users', header: 'Users', align: 'right', render: ({ t }) => t.userCount },
            {
              key: 'approvals',
              header: 'Approvals pending',
              align: 'right',
              render: ({ card }) => card?.row.pendingApprovals ?? '—',
            },
            {
              key: 'oldest',
              header: 'Oldest pending',
              render: ({ card }) => (card?.row.oldestPendingAt ? opsAgo(card.row.oldestPendingAt, now) : '—'),
            },
            {
              key: 'sync',
              header: 'Last mail sync',
              render: ({ card }) =>
                !card || (card.row.activeMailboxes === 0 && !card.row.lastMailSyncAt)
                  ? 'No mailbox'
                  : opsAgo(card.row.lastMailSyncAt, now),
            },
            {
              key: 'connections',
              header: 'Connections',
              render: ({ card }) => {
                const all = card?.row.connections ?? [];
                if (all.length === 0) return <StatusDot tone="muted">None</StatusDot>;
                const ok = all.filter((c) => c.status === 'connected').length;
                return (
                  <StatusDot tone={ok === all.length ? 'ok' : 'warn'}>
                    {ok} of {all.length} connected
                  </StatusDot>
                );
              },
            },
            {
              key: 'spend',
              header: 'AI spend · month',
              align: 'right',
              render: ({ card }) =>
                card
                  ? `USD ${card.row.spendMonthUsd.toFixed(2)} / ${card.budgetUsd ?? DEFAULT_MONTHLY_AI_BUDGET_USD}`
                  : '—',
            },
            {
              key: 'health',
              header: 'Health',
              render: ({ card }) =>
                card ? <StatusDot tone={LEVEL_TONE[card.level]}>{healthWords(card.metrics)}</StatusDot> : '—',
            },
          ]}
        />
      </Panel>

      <section className="panel ops-strip ops-callout" aria-label="Adding a client">
        <div className="ops-two-line">
          <span>Adding a client</span>
          <span className="meta">
            Creates the tenant, its crew for the chosen package (draft-only, D9) and an owner invite.
            Mailboxes, WhatsApp and accounting are connected from the tenant page.
          </span>
        </div>
        <Button href="/ops/tenants/new" variant="secondary">
          Add a client
        </Button>
      </section>
    </>
  );
}
