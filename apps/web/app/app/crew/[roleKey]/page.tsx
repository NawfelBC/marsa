import { CREW, CREW_ROLE_KEYS, type CrewRoleKey, type Package } from '@marsa/core/crew';
import { CREW_PROMPTS, MODE_LABEL, canSwitchMode } from '@marsa/core/crew-modes';
import { CREW_MODES, type CrewMode } from '@marsa/core/enums';
import { monthName, periodSoFar, shortMonthName } from '@marsa/core/metrics';
import { localDateString } from '@marsa/core/time';
import { crewOfJob } from '@marsa/jobs';
import { crewStatsRepo, memoryRepo, metrics, pricingRepo, tenantsRepo } from '@marsa/db';
import {
  Breadcrumbs,
  Button,
  Card,
  CardHeader,
  Cell,
  Chip,
  CrewIcon,
  EmptyState,
  GroupedList,
  IconTile,
  KeyValue,
  MobileCard,
  MobileSection,
  MobileStat,
  Progress,
  StatGrid,
  Tabs,
} from '@marsa/ui';
import { Check, Lightbulb } from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { CSSProperties, ReactNode } from 'react';
import { shellData } from '../../_shell/data';
import { AppScreen } from '../../_shell/screen';
import { crewFigures } from '../_lib/figures';
import {
  approvalChip,
  codeActionLine,
  pricingOverview,
  profileLine,
  rateSheetView,
  roleRules,
  ruleLine,
} from '../_lib/member';
import {
  PACKAGE_LABEL,
  STATUS_CHIP,
  crewStatus,
  pitchSentence,
  roleStats,
  talkToOperatorHref,
} from '../_lib/view';
import { ModeSwitch, ProposalActions, RuleSwitch, type ModeOption } from './forms';

type Tab = 'overview' | 'rules' | 'learned' | 'activity';
const TABS: Array<{ id: Tab; label: string; short: string }> = [
  { id: 'overview', label: 'Overview', short: 'Overview' },
  { id: 'rules', label: 'Rules it follows', short: 'Rules' },
  { id: 'learned', label: 'What it learned', short: 'Learned' },
  { id: 'activity', label: 'Activity', short: 'Activity' },
];
/** Crew members whose work is priced from rate sheets (02 §2.10 "Rate sheets it uses"). */
const RATE_ROLES: readonly CrewRoleKey[] = ['pricing_officer', 'procurement_officer', 'tender_analyst'];
const MARGIN_ROLES: readonly CrewRoleKey[] = ['pricing_officer', 'tender_analyst', 'cost_controller'];
const GOLDEN_WINDOW = 30 * 86_400_000;
const ACTIVITY_PAGE = 30;

const isRole = (v: string): v is CrewRoleKey => (CREW_ROLE_KEYS as readonly string[]).includes(v);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ roleKey: string }>;
}): Promise<Metadata> {
  const { roleKey } = await params;
  return { title: isRole(roleKey) ? CREW[roleKey].title : 'Your crew' };
}

/** Where an activity entry leads (02 §2.10: links to the subjects). */
function subjectHref(e: {
  subjectType: string | null;
  subjectId: string | null;
  shipmentRef: string | null;
}) {
  if (e.subjectType === 'shipment' && e.shipmentRef) return `/app/shipments/${e.shipmentRef}`;
  if (!e.subjectId) return null;
  const base: Record<string, string> = {
    approval: '/app/approvals/',
    quote: '/app/quotes/',
    supplier_invoice: '/app/invoices/',
    message: '/app/inbox/',
    tender: '/app/tenders/',
    organization: '/app/customers/',
  };
  return e.subjectType && base[e.subjectType] ? `${base[e.subjectType]}${e.subjectId}` : null;
}

const kv: CSSProperties = { display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13.5 };

export default async function CrewMemberPage({
  params,
  searchParams,
}: {
  params: Promise<{ roleKey: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { roleKey } = await params;
  if (!isRole(roleKey)) notFound();
  const query = await searchParams;
  const tab: Tab = TABS.some((t) => t.id === query.tab) ? (query.tab as Tab) : 'overview';
  const actionFilter = typeof query.action === 'string' && query.action ? query.action : undefined;
  // The page cursor: the last entry shown (time and id, so entries with the same time are never skipped).
  const before =
    typeof query.before === 'string' &&
    !Number.isNaN(Date.parse(query.before)) &&
    typeof query.beforeId === 'string' &&
    /^[0-9a-f-]{36}$/i.test(query.beforeId)
      ? { createdAt: new Date(query.before), id: query.beforeId }
      : undefined;
  const { user, scope, tenant, rules, now } = await shellData();
  const tz = tenant.timezone;
  const pkg = tenant.package as Package;
  const role = CREW[roleKey];
  const month = periodSoFar('month', now, tz, '00:00');

  const [crewRows, attention, proposals, learnedRules, examples, figures, tasks, unedited] =
    await Promise.all([
      tenantsRepo.listCrew(scope),
      metrics.crewNeedingAttention(scope, now, crewOfJob),
      memoryRepo.proposals(scope, roleKey),
      memoryRepo.rulesOf(scope, roleKey),
      memoryRepo.exampleCount(scope, roleKey),
      crewFigures(scope, {
        now,
        timeZone: tz,
        currency: tenant.currency,
        brief: {
          enabled: rules.brief.enabled,
          time: rules.brief.time,
          weeklyReportDay: rules.brief.weeklyReportDay,
        },
      }),
      metrics.tasksByCrew(scope, month),
      metrics.approvedWithoutEdits(scope, month, roleKey),
    ]);
  const row = crewRows.find((r) => r.roleKey === roleKey);
  const status = crewStatus(roleKey, { package: pkg, row, attention: new Set(attention) });
  const hired = status !== 'not_hired';
  const chip = STATUS_CHIP[status];
  const operatorName = user.operator ? user.name : null;
  const canDecide = user.role === 'owner' || user.role === 'manager' || user.operator !== null;
  const usesRates = RATE_ROLES.includes(roleKey);
  const usesMargins = MARGIN_ROLES.includes(roleKey);
  const [sheets, marginRules, pricing, activity, actions] = await Promise.all([
    usesRates && tab === 'overview' ? pricingRepo.listRateSheets(scope) : Promise.resolve([]),
    usesMargins && (tab === 'overview' || tab === 'rules')
      ? pricingRepo.listMarginRules(scope)
      : Promise.resolve([]),
    roleKey === 'pricing_officer' && tab === 'overview'
      ? crewStatsRepo.pricingMonth(scope, month)
      : Promise.resolve(null),
    tab === 'activity'
      ? crewStatsRepo.roleActivity(scope, {
          roleKey,
          limit: ACTIVITY_PAGE + 1,
          ...(before ? { before } : {}),
          ...(actionFilter ? { action: actionFilter } : {}),
        })
      : Promise.resolve([]),
    tab === 'activity' ? crewStatsRepo.roleActions(scope, roleKey) : Promise.resolve([]),
  ]);
  const requests = pricing ? (await metrics.quoteRequestStats(scope, month)).requests : 0;

  // The mode switch (D9): what this person may choose, and why not.
  const mode: CrewMode = row?.mode ?? 'off';
  const actor = user.operator
    ? 'operator'
    : user.role === 'owner' || user.role === 'manager'
      ? user.role
      : 'staff';
  const goldenPassed =
    actor === 'operator' && !user.tenantIsDemo && mode !== 'normal'
      ? await tenantsRepo.goldenTestPassed(scope, {
          suites: CREW_PROMPTS[roleKey],
          since: new Date(now.getTime() - GOLDEN_WINDOW),
        })
      : false;
  const modeOptions: ModeOption[] = (['normal', 'draft_only', 'off'] as const)
    .filter((m) => CREW_MODES.includes(m))
    .map((m) => {
      const d = canSwitchMode({ from: mode, to: m, actor, isDemo: user.tenantIsDemo, goldenPassed });
      return { mode: m, label: MODE_LABEL[m], ...(d.ok || m === mode ? {} : { disabledReason: d.reason }) };
    });
  const modeSwitch = hired ? (
    <ModeSwitch
      roleKey={roleKey}
      title={role.title}
      mode={mode}
      options={modeOptions}
      actingAs={operatorName}
    />
  ) : null;

  const rulesInfo = roleRules(roleKey, rules);
  const today = localDateString(now, tz);
  // Oldest first, as the sheets were set up (the repo lists the newest first).
  const sheetRows = [...sheets]
    .reverse()
    .filter((s) => s.status !== 'failed' && s.status !== 'importing')
    .slice(0, 6);
  const customerMargins = marginRules.filter((m) => m.scope === 'customer').length;
  const talkHref = talkToOperatorHref(rules.operator.whatsappSupportNumber, tenant.name);

  const stats: Array<{
    label: string;
    shortLabel: string;
    value: string;
    note?: string;
    progress?: number | null;
  }> = pricing
    ? pricingOverview(
        {
          requests,
          handovers: pricing.handovers,
          medianDraftSeconds: pricing.medianDraftSeconds,
          unedited: unedited.percent,
        },
        { month: monthName(now, tz), monthShort: shortMonthName(now, tz) },
      )
    : [
        {
          label: `Tasks, ${monthName(now, tz)}`,
          shortLabel: `Tasks, ${shortMonthName(now, tz)}`,
          value: (tasks.get(roleKey) ?? 0).toLocaleString('en-US'),
        },
        {
          label: 'Approved without edits',
          shortLabel: 'No edits needed',
          value: unedited.percent === null ? '—' : `${unedited.percent}%`,
          progress: unedited.percent,
        },
        ...roleStats(roleKey, figures).map((s) => ({ label: s.label, shortLabel: s.label, value: s.value })),
      ];

  // ---------- Shared pieces ----------

  const chips = (
    <div className="m-cluster" style={{ gap: 8 }}>
      <Chip tone={chip.tone} dot={hired}>
        {chip.label}
      </Chip>
      <Chip tone="muted">{PACKAGE_LABEL[role.package]}</Chip>
      {hired ? <Chip tone="muted">{approvalChip(roleKey, rules)}</Chip> : null}
      {hired && mode === 'draft_only' ? <Chip tone="info">Drafts only</Chip> : null}
    </div>
  );

  const learnedHeader = (
    <CardHeader
      title="What it learned from your team"
      subtitle="Corrections become rules after you confirm them"
      action={proposals.length > 0 ? <Chip tone="accent">{proposals.length} to confirm</Chip> : undefined}
    />
  );

  const proposalRows = proposals.map((p) => (
    <div key={p.id} className="m-row is-on" style={{ flexWrap: 'wrap' }}>
      <IconTile tone="accent">
        <Lightbulb size={18} strokeWidth={1.8} aria-hidden="true" />
      </IconTile>
      <div className="m-row-main" style={{ minWidth: 220 }}>
        <span className="m-title">{p.title}</span>
        {p.evidence ? <span className="m-desc">{p.evidence}</span> : null}
      </div>
      <ProposalActions
        id={p.id}
        instruction={p.instruction ?? ''}
        actingAs={operatorName}
        canDecide={canDecide}
      />
    </div>
  ));

  const ruleRows = (limit?: number) =>
    learnedRules.slice(0, limit).map((r) => {
      const code = codeActionLine(r.action);
      return (
        <div key={r.id} className="m-row" style={{ flexWrap: 'wrap' }}>
          <IconTile tone={r.active ? 'ok' : 'muted'}>
            <Check size={18} strokeWidth={1.8} aria-hidden="true" />
          </IconTile>
          <div className="m-row-main" style={{ minWidth: 220 }}>
            <span className="m-title">{r.title}</span>
            <span className="m-desc">
              {ruleLine(r, tz)}
              {r.organizationName ? ` · for ${r.organizationName}` : ''}
              {code ? ` · ${code}` : ''}
            </span>
          </div>
          {canDecide && limit === undefined ? (
            <RuleSwitch id={r.id} active={r.active} title={r.title} actingAs={operatorName} />
          ) : null}
        </div>
      );
    });

  const learnedEmpty = (
    <EmptyState>
      Nothing learned yet. When your team corrects its drafts the same way a few times, it proposes a rule
      here.
    </EmptyState>
  );

  const rateSheetsCard = usesRates ? (
    <Card
      as="section"
      aria-labelledby="rate-sheets"
      style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
    >
      <h2 className="m-h2" id="rate-sheets">
        Rate sheets it uses
      </h2>
      {sheetRows.length === 0 ? <EmptyState>No rate sheet yet.</EmptyState> : null}
      {sheetRows.map((s) => {
        const v = rateSheetView(s, today);
        return (
          <div key={s.id} className="m-row">
            <div className="m-row-main">
              <a
                className="m-title"
                style={{ fontSize: 14, color: 'var(--text)' }}
                href={`/app/settings/rate-sheets/${s.id}`}
              >
                {s.name}
              </a>
              <span className="m-desc">{v.line}</span>
            </div>
            <Chip tone={v.chip.tone}>{v.chip.label}</Chip>
          </div>
        );
      })}
      <Button href="/app/settings/rate-sheets" variant="secondary">
        Upload a new rate sheet
      </Button>
    </Card>
  ) : null;

  const marginItems = [
    { label: 'Default margin', value: `${rules.pricing.defaultMarkupPercent}%` },
    { label: 'Minimum, needs manager below', value: `${rules.pricing.minimumMarginPercent}%` },
    { label: 'Customer-specific rules', value: String(customerMargins) },
  ];
  const marginCard = usesMargins ? (
    <Card
      as="section"
      aria-labelledby="margin-rules"
      style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
    >
      <div className="m-head">
        <h2 className="m-h2" id="margin-rules">
          Margin rules
        </h2>
        <a href="/app/settings/pricing" style={{ fontSize: 13, fontWeight: 700 }}>
          Edit
        </a>
      </div>
      {marginItems.map((m) => (
        <div key={m.label} style={kv}>
          <span style={{ color: 'var(--muted)' }}>{m.label}</span>
          <span className="m-num" style={{ fontWeight: 700 }}>
            {m.value}
          </span>
        </div>
      ))}
    </Card>
  ) : null;

  const activityTimes = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: tz,
  });
  const shown = activity.slice(0, ACTIVITY_PAGE);
  const older = activity.length > ACTIVITY_PAGE ? shown[shown.length - 1]! : null;
  const tabHref = (t: Tab, extra = '') =>
    `/app/crew/${roleKey}${t === 'overview' ? '' : `?tab=${t}`}${extra}`;
  const activityFilter = (
    <nav className="m-cluster" aria-label="Filter activity" style={{ gap: 6 }}>
      {[{ action: '', count: 0 }, ...actions].map((a) => {
        const on = (actionFilter ?? '') === a.action;
        return (
          <a
            key={a.action || 'all'}
            href={tabHref('activity', a.action ? `&action=${encodeURIComponent(a.action)}` : '')}
            className={on ? 'm-chip m-chip--accent' : 'm-chip m-chip--muted'}
            aria-current={on ? 'true' : undefined}
          >
            {a.action ? a.action.replace(/[._]/g, ' ') : 'All'}
          </a>
        );
      })}
    </nav>
  );
  const activityList = (
    <>
      {shown.length === 0 ? <EmptyState>No activity yet.</EmptyState> : null}
      {shown.map((e) => {
        const href = subjectHref(e);
        return (
          <div key={e.id} className="m-row">
            <span className="m-num" style={{ fontSize: 12.5, color: 'var(--muted)', minWidth: 96 }}>
              {activityTimes.format(e.createdAt)}
            </span>
            <div className="m-row-main">
              {href ? (
                <a className="m-title" style={{ fontSize: 14, color: 'var(--text)' }} href={href}>
                  {e.summary}
                </a>
              ) : (
                <span className="m-title" style={{ fontSize: 14 }}>
                  {e.summary}
                </span>
              )}
            </div>
            {user.operator && e.aiCallId ? (
              <a href={`/ops/ai-calls/${e.aiCallId}`} style={{ fontSize: 12.5, fontWeight: 700 }}>
                AI call
              </a>
            ) : null}
          </div>
        );
      })}
      {older ? (
        <a
          href={tabHref(
            'activity',
            `${actionFilter ? `&action=${encodeURIComponent(actionFilter)}` : ''}&before=${encodeURIComponent(older.createdAt.toISOString())}&beforeId=${older.id}`,
          )}
          style={{ fontSize: 13, fontWeight: 700 }}
        >
          Older activity
        </a>
      ) : null}
    </>
  );

  const notHiredBody = (
    <Card style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <p className="m-sub">
        {pitchSentence(roleKey)}. The {role.title} comes with the {PACKAGE_LABEL[role.package]}.
      </p>
      {talkHref ? (
        <Button href={talkHref} variant="secondary" target="_blank" rel="noopener noreferrer">
          Talk to your operator
        </Button>
      ) : null}
    </Card>
  );

  // ---------- Desktop ----------

  const overviewDesktop = (
    <>
      <section
        aria-label={`${monthName(now, tz)} performance`}
        style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 16 }}
      >
        {stats.map((s) => (
          <Card key={s.label} className="m-stat">
            <span className="m-stat-label">{s.label}</span>
            <span className="m-stat-value">{s.value}</span>
            {s.progress !== undefined ? <Progress value={s.progress ?? 0} label={s.label} /> : null}
            {s.note ? <span style={{ fontSize: 13, color: 'var(--muted)' }}>{s.note}</span> : null}
          </Card>
        ))}
      </section>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
        <Card
          as="section"
          aria-label="What it learned"
          style={{ flex: '3 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }}
        >
          {learnedHeader}
          {proposals.length === 0 && learnedRules.length === 0 ? learnedEmpty : null}
          {proposalRows}
          {ruleRows(4)}
          {learnedRules.length > 4 || proposals.length > 0 ? (
            <a href={tabHref('learned')} style={{ fontSize: 13, fontWeight: 700 }}>
              Everything it learned
            </a>
          ) : null}
        </Card>
        {rateSheetsCard || marginCard ? (
          <aside
            style={{ flex: '2 1 320px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}
          >
            {rateSheetsCard}
            {marginCard}
          </aside>
        ) : null}
      </div>
    </>
  );

  const rulesDesktop = (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
      <Card
        as="section"
        aria-labelledby="rules-it-follows"
        style={{ flex: '3 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }}
      >
        <div className="m-head">
          <h2 className="m-h2" id="rules-it-follows">
            Rules it follows
          </h2>
          <a href={rulesInfo.href} style={{ fontSize: 13, fontWeight: 700 }}>
            Change in Settings
          </a>
        </div>
        {rulesInfo.items.map((i) => (
          <div key={i.label} style={kv}>
            <span style={{ color: 'var(--muted)' }}>{i.label}</span>
            <span style={{ fontWeight: 700, textAlign: 'right' }}>{i.value}</span>
          </div>
        ))}
      </Card>
      {marginCard ? <aside style={{ flex: '2 1 320px', minWidth: 0 }}>{marginCard}</aside> : null}
    </div>
  );

  const learnedDesktop = (
    <Card
      as="section"
      aria-label="What it learned"
      style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
    >
      {learnedHeader}
      {proposals.length === 0 && learnedRules.length === 0 ? learnedEmpty : null}
      {proposalRows}
      {ruleRows()}
      <p style={{ fontSize: 13, color: 'var(--muted)' }}>
        {examples === 0
          ? 'No examples from edits yet.'
          : `${examples.toLocaleString('en-US')} ${examples === 1 ? 'example' : 'examples'} from your team's edits in use: examples apply right away, rules after you confirm them.`}
      </p>
    </Card>
  );

  const activityDesktop = (
    <Card as="section" aria-label="Activity" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <CardHeader title="Activity" subtitle="Everything it did, newest first" />
      {activityFilter}
      {activityList}
    </Card>
  );

  const tabBody: Record<Tab, ReactNode> = {
    overview: overviewDesktop,
    rules: rulesDesktop,
    learned: learnedDesktop,
    activity: activityDesktop,
  };

  const desktop = (
    <>
      <Breadcrumbs items={[{ label: 'Your crew', href: '/app/crew' }, { label: role.title }]} />
      <Card
        as="section"
        glow={hired}
        aria-label="Profile"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 20,
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div style={{ display: 'flex', gap: 18, alignItems: 'center', minWidth: 0, flex: '1 1 420px' }}>
          <span
            className={hired ? 'm-tile m-tile--accent' : 'm-tile'}
            aria-hidden="true"
            style={{
              width: 72,
              height: 72,
              borderRadius: 22,
              flexShrink: 0,
              boxShadow: hired ? '0 0 0 6px rgba(242,107,58,.12)' : undefined,
            }}
          >
            <CrewIcon role={roleKey} size={30} />
          </span>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
            <h1 className="m-h1">{role.title}</h1>
            <span style={{ fontSize: 14, color: 'var(--text-2)' }}>
              {profileLine(role.assists, role.job)}
            </span>
            {chips}
          </div>
        </div>
        {modeSwitch}
      </Card>
      {hired ? (
        <>
          <Tabs
            label={`${role.title} sections`}
            value={tab}
            items={TABS.map((t) => ({ id: t.id, label: t.label, href: tabHref(t.id) }))}
          />
          {tabBody[tab]}
        </>
      ) : (
        notHiredBody
      )}
    </>
  );

  // ---------- Phone ----------

  const overviewMobile = (
    <>
      <StatGrid>
        {stats.map((s) => (
          <MobileStat key={s.label} label={s.shortLabel} value={s.value} note={s.note}>
            {s.progress !== undefined ? <Progress thin value={s.progress ?? 0} label={s.label} /> : null}
          </MobileStat>
        ))}
      </StatGrid>
      <MobileSection
        title="Learned from your team"
        aside={proposals.length > 0 ? <Chip tone="accent">{proposals.length} to confirm</Chip> : undefined}
      >
        <p className="mm-sub" style={{ fontSize: 13, marginTop: -4 }}>
          Corrections become rules after you confirm them.
        </p>
        {proposals.length === 0 && learnedRules.length === 0 ? learnedEmpty : null}
        {proposals.map((p) => (
          <div
            key={p.id}
            className="mm-item is-on"
            style={{ flexDirection: 'column', gap: 10, alignItems: 'stretch' }}
          >
            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              <IconTile tone="accent">
                <Lightbulb size={18} strokeWidth={1.8} aria-hidden="true" />
              </IconTile>
              <div className="mm-item-main">
                <span className="mm-title">{p.title}</span>
                {p.evidence ? <span className="mm-desc">{p.evidence}</span> : null}
              </div>
            </div>
            <ProposalActions
              id={p.id}
              instruction={p.instruction ?? ''}
              actingAs={operatorName}
              canDecide={canDecide}
            />
          </div>
        ))}
        {learnedRules.length > 0 ? (
          <GroupedList label="Rules it follows from your team">
            {learnedRules.slice(0, tab === 'overview' ? 4 : undefined).map((r) => (
              <Cell
                key={r.id}
                icon={
                  <span
                    className={r.active ? 'm-tile m-tile--ok' : 'm-tile'}
                    aria-hidden="true"
                    style={{ width: 32, height: 32, borderRadius: 10 }}
                  >
                    <Check size={16} strokeWidth={1.8} />
                  </span>
                }
                title={r.title}
                desc={ruleLine(r, tz)}
                {...(canDecide && tab === 'learned'
                  ? {
                      value: (
                        <RuleSwitch id={r.id} active={r.active} title={r.title} actingAs={operatorName} />
                      ),
                    }
                  : {})}
              />
            ))}
          </GroupedList>
        ) : null}
      </MobileSection>
      {usesRates ? (
        <MobileSection
          title="Rate sheets it uses"
          link={{ href: '/app/settings/rate-sheets', label: 'Upload' }}
        >
          <GroupedList label="Rate sheets">
            {sheetRows.map((s) => {
              const v = rateSheetView(s, today);
              return (
                <Cell
                  key={s.id}
                  title={s.name}
                  desc={v.line}
                  value={<Chip tone={v.chip.tone}>{v.chip.label}</Chip>}
                />
              );
            })}
          </GroupedList>
        </MobileSection>
      ) : null}
      {usesMargins ? (
        <MobileSection title="Margin rules" link={{ href: '/app/settings/pricing', label: 'Edit' }}>
          <MobileCard style={{ padding: '14px 16px' }}>
            {marginItems.map((m) => (
              <KeyValue key={m.label} label={m.label} value={m.value} />
            ))}
          </MobileCard>
        </MobileSection>
      ) : null}
    </>
  );

  const mobileTab: Record<Tab, ReactNode> = {
    overview: overviewMobile,
    rules: (
      <MobileSection title="Rules it follows" link={{ href: rulesInfo.href, label: 'Settings' }}>
        <MobileCard style={{ padding: '14px 16px' }}>
          {rulesInfo.items.map((i) => (
            <KeyValue key={i.label} label={i.label} value={i.value} />
          ))}
        </MobileCard>
        {usesMargins ? (
          <MobileCard style={{ padding: '14px 16px' }}>
            {marginItems.map((m) => (
              <KeyValue key={m.label} label={m.label} value={m.value} />
            ))}
          </MobileCard>
        ) : null}
      </MobileSection>
    ),
    learned: overviewMobile,
    activity: (
      <MobileSection title="Activity">
        {activityFilter}
        <MobileCard style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>{activityList}</MobileCard>
      </MobileSection>
    ),
  };

  const mobileBody = (
    <>
      <MobileCard
        glow={hired}
        aria-label="Profile"
        style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
      >
        <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
          <span
            className={hired ? 'm-tile m-tile--accent' : 'm-tile'}
            aria-hidden="true"
            style={{
              width: 60,
              height: 60,
              borderRadius: 18,
              flexShrink: 0,
              boxShadow: hired ? '0 0 0 5px rgba(242,107,58,.12)' : undefined,
            }}
          >
            <CrewIcon role={roleKey} size={26} />
          </span>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
            <h1 className="mm-h1" style={{ fontSize: 23 }}>
              {role.title}
            </h1>
            <Chip tone={chip.tone} dot={hired} style={{ alignSelf: 'flex-start' }}>
              {chip.label}
            </Chip>
          </div>
        </div>
        <span style={{ fontSize: 13.5, lineHeight: 1.5, color: 'var(--text-2)' }}>
          {profileLine(role.assists, role.job)}
        </span>
        <div className="m-cluster" style={{ gap: 6 }}>
          <Chip tone="muted">{PACKAGE_LABEL[role.package]}</Chip>
          {hired ? <Chip tone="muted">{approvalChip(roleKey, rules)}</Chip> : null}
        </div>
        {modeSwitch}
      </MobileCard>
      {hired ? (
        <>
          <nav className="mm-seg" aria-label={`${role.title} sections`}>
            {TABS.map((t) => (
              <a
                key={t.id}
                href={tabHref(t.id)}
                className={t.id === tab ? 'is-on' : undefined}
                aria-current={t.id === tab ? 'page' : undefined}
              >
                {t.short}
              </a>
            ))}
          </nav>
          {mobileTab[tab]}
        </>
      ) : (
        notHiredBody
      )}
    </>
  );

  return (
    <AppScreen
      active="crew"
      desktop={desktop}
      mobile={{
        title: role.title,
        subtitle: 'Your crew',
        back: { href: '/app/crew', label: 'Your crew' },
        body: mobileBody,
      }}
    />
  );
}
