import { CREW, CREW_ROLE_KEYS, type CrewRoleKey, type Package } from '@marsa/core/crew';
import { CREW_PROMPTS, MODE_LABEL, canSwitchMode } from '@marsa/core/crew-modes';
import { CREW_MODES, type CrewMode } from '@marsa/core/enums';
import { monthName, periodSoFar, shortDate, untilReal } from '@marsa/core/metrics';
import { localDateString } from '@marsa/core/time';
import { crewOfJob } from '@marsa/jobs';
import { crewStatsRepo, memoryRepo, metrics, pricingRepo, rateMemoryRepo, tenantsRepo } from '@marsa/db';
import {
  Breadcrumbs,
  Button,
  CrewIcon,
  EmptyState,
  Fact,
  FactsStrip,
  KeyValue,
  Panel,
  Section,
  Segmented,
  StatusDot,
  Tabs,
  cx,
} from '@marsa/ui';
import { ChevronRight, Upload } from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { clock } from '@/lib/server';
import { shellData } from '../../_shell/data';
import { AppScreen } from '../../_shell/screen';
import { crewFigures } from '../_lib/figures';
import {
  activityWhen,
  approvalChip,
  codeActionLine,
  pricingOverview,
  profileLine,
  rateSheetView,
  roleRules,
  ruleLine,
  type MonthFact,
} from '../_lib/member';
import {
  PACKAGE_LABEL,
  STATUS,
  crewStatus,
  pitchSentence,
  roleFigures,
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
/** Entries the overview shows; the Activity tab has the rest. */
const RECENT = 5;
/** The header's button to the settings a crew member follows (design: "Pricing rules"). */
const SETTINGS_LABEL: Record<string, string> = {
  '/app/settings/pricing': 'Pricing rules',
  '/app/settings/documents': 'Document rules',
  '/app/settings/invoices': 'Invoice rules',
  '/app/settings/approvals': 'Approval rules',
  '/app/settings/brief': 'Brief settings',
  '/app/settings/connections': 'Connections',
  '/app/settings/knowledge': 'Knowledge',
};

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
  const month = untilReal(periodSoFar('month', now, tz, '00:00'), clock.now());

  const [crewRows, attention, proposals, learnedRules, examples, figures, tasks, memory, unedited] =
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
      roleKey === 'pricing_officer' ? rateMemoryRepo.memoryStats(scope) : Promise.resolve(null),
      metrics.approvedWithoutEdits(scope, month, roleKey),
    ]);
  const row = crewRows.find((r) => r.roleKey === roleKey);
  const status = crewStatus(roleKey, { package: pkg, row, attention: new Set(attention) });
  const hired = status !== 'not_hired';
  const statusView = STATUS[status];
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
      : tab === 'overview'
        ? crewStatsRepo.roleActivity(scope, { roleKey, limit: RECENT })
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
  const modeSwitch = (phone: boolean) =>
    hired ? (
      <ModeSwitch
        roleKey={roleKey}
        title={role.title}
        mode={mode}
        options={modeOptions}
        actingAs={operatorName}
        phone={phone}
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
  const { today: todayFigure, record } = roleFigures(roleKey, figures);
  const activeRules = learnedRules.filter((r) => r.active).length;
  const learnedCount = proposals.length + learnedRules.length;
  const monthTitle = monthName(now, tz);

  // The month's figures: the Pricing Officer's own (02 §2.10), the others' tasks, edits and track record.
  const facts: MonthFact[] = pricing
    ? pricingOverview({
        requests,
        handovers: pricing.handovers,
        medianDraftSeconds: pricing.medianDraftSeconds,
        unedited: unedited.percent,
      })
    : [
        { label: 'Tasks', shortLabel: 'Tasks', value: (tasks.get(roleKey) ?? 0).toLocaleString('en-US') },
        {
          label: 'Approved without edits',
          shortLabel: 'No edits',
          value: unedited.percent === null ? '—' : `${unedited.percent}%`,
          note: 'sent as drafted',
        },
        {
          label: record.label.charAt(0).toUpperCase() + record.label.slice(1),
          shortLabel: record.label.split(',')[0]!,
          value: record.value,
        },
      ];
  const todayLine = (
    <span className="meta">
      Today: <strong className="num crew-today">{todayFigure.value}</strong> {todayFigure.label}
    </span>
  );
  const tabHref = (t: Tab, extra = '') =>
    `/app/crew/${roleKey}${t === 'overview' ? '' : `?tab=${t}`}${extra}`;

  // ---------- Shared pieces ----------

  const statusLine = (
    <div className="crew-status">
      <StatusDot tone={statusView.tone}>{statusView.label}</StatusDot>
      <span className="meta">{PACKAGE_LABEL[role.package]}</span>
      {hired ? <span className="meta">{approvalChip(roleKey, rules)}</span> : null}
      {hired && mode === 'draft_only' ? (
        <span className="meta">Drafts only: approving sends nothing</span>
      ) : null}
    </div>
  );

  const proposalCards = (phone: boolean) =>
    proposals.map((p) => (
      <section
        key={p.id}
        className={cx(phone ? 'group' : 'panel', 'crew-proposal', phone && 'phone')}
        aria-label="Learned rule to confirm"
      >
        <div className="crew-proposal-main">
          <span className="crew-new">
            <i aria-hidden="true" />
            {phone ? 'Learned rule to confirm' : 'New rule to confirm'}
          </span>
          <span className="crew-proposal-title">{p.title}</span>
          <span className={phone ? 'crew-proposal-text' : 'meta'}>
            {p.evidence ? `${p.evidence.replace(/\.$/, '')}. ` : ''}Learned rules change wording and order
            only, never prices.
          </span>
        </div>
        <ProposalActions
          id={p.id}
          instruction={p.instruction ?? ''}
          actingAs={operatorName}
          canDecide={canDecide}
          phone={phone}
        />
      </section>
    ));

  const ruleRows = (limit?: number) =>
    learnedRules.slice(0, limit).map((r) => {
      const code = codeActionLine(r.action);
      return (
        <div key={r.id} className="row crew-rule">
          <div className="row-main">
            <span className={cx('crew-rule-title', !r.active && 'off')}>{r.title}</span>
            <span className="meta">
              {ruleLine(r, tz)}
              {r.organizationName ? ` · for ${r.organizationName}` : ''}
              {code ? ` · ${code}` : ''}
            </span>
          </div>
          {canDecide ? (
            <RuleSwitch id={r.id} active={r.active} title={r.title} actingAs={operatorName} />
          ) : null}
        </div>
      );
    });

  const learnedEmpty = (
    <EmptyState title="Nothing learned yet">
      When your team corrects its drafts the same way a few times, it proposes a rule here.
    </EmptyState>
  );

  const rateSheets = usesRates ? (
    <Section title="Rate sheets it uses">
      {sheetRows.length === 0 ? (
        <p className="meta">No rate sheet yet.</p>
      ) : (
        <div className="crew-sheets">
          {sheetRows.map((s) => {
            const v = rateSheetView(s, today);
            return (
              <div key={s.id} className="crew-sheet">
                <div className="stack" style={{ gap: 1, minWidth: 0 }}>
                  <a href={`/app/settings/rate-sheets/${s.id}`} className="crew-sheet-name">
                    {s.name}
                  </a>
                  <span className="meta num">{v.line.charAt(0).toUpperCase() + v.line.slice(1)}</span>
                </div>
                <StatusDot tone={v.chip.tone}>{v.chip.label}</StatusDot>
              </div>
            );
          })}
        </div>
      )}
      <Button href="/app/settings/rate-sheets" variant="secondary" className="crew-upload">
        <Upload size={14} strokeWidth={1.8} aria-hidden="true" />
        Upload a new rate sheet
      </Button>
    </Section>
  ) : null;

  const marginItems = [
    { label: 'Default margin', value: `${rules.pricing.defaultMarkupPercent}%` },
    { label: 'Minimum, needs a manager below', value: `${rules.pricing.minimumMarginPercent}%` },
    { label: 'Customer-specific rules', value: String(customerMargins) },
  ];
  const marginSection = usesMargins ? (
    <Section
      title="Margin rules"
      action={
        <a href="/app/settings/pricing" className="lnk">
          Edit
        </a>
      }
    >
      <KeyValue items={marginItems} className="num" />
    </Section>
  ) : null;

  const activityTimes = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: tz,
  });
  const shown = activity.slice(0, tab === 'activity' ? ACTIVITY_PAGE : RECENT);
  const older = tab === 'activity' && activity.length > ACTIVITY_PAGE ? shown[shown.length - 1]! : null;
  const activityFilter = (
    <nav className="chips crew-chips" aria-label="Filter activity">
      {[{ action: '', count: 0 }, ...actions].map((a) => {
        const on = (actionFilter ?? '') === a.action;
        return (
          <a
            key={a.action || 'all'}
            href={tabHref('activity', a.action ? `&action=${encodeURIComponent(a.action)}` : '')}
            className={cx('chip', on && 'on')}
            aria-current={on ? 'true' : undefined}
          >
            {a.action ? a.action.replace(/[._]/g, ' ') : 'All'}
          </a>
        );
      })}
    </nav>
  );
  const activityList = (full: boolean) =>
    shown.length === 0 ? (
      <p className="meta">No activity yet.</p>
    ) : (
      <ol className={cx('crew-tl', full && 'wide')}>
        {shown.map((e) => {
          const href = subjectHref(e);
          return (
            <li key={e.id}>
              <span className="meta num">
                {full ? activityTimes.format(e.createdAt) : activityWhen(e.createdAt, now, tz)}
              </span>
              <div className="crew-tl-body">
                {href ? <a href={href}>{e.summary}</a> : <span>{e.summary}</span>}
                {user.operator && e.aiCallId ? (
                  <a href={`/ops/ai-calls/${e.aiCallId}`} className="lnk">
                    AI call
                  </a>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    );
  const olderLink = older ? (
    <a
      className="lnk"
      href={tabHref(
        'activity',
        `${actionFilter ? `&action=${encodeURIComponent(actionFilter)}` : ''}&before=${encodeURIComponent(older.createdAt.toISOString())}&beforeId=${older.id}`,
      )}
    >
      Older activity
    </a>
  ) : null;

  const notHiredBody = (
    <Panel padded className="stack" style={{ gap: 12 }}>
      <p className="page-sub">
        {pitchSentence(roleKey)}. The {role.title} comes with the {PACKAGE_LABEL[role.package]}.
      </p>
      {talkHref ? (
        <Button
          href={talkHref}
          variant="secondary"
          target="_blank"
          rel="noopener noreferrer"
          className="crew-upload"
        >
          Talk to your operator
        </Button>
      ) : null}
    </Panel>
  );

  const rulesItems = <KeyValue items={rulesInfo.items.map((i) => ({ label: i.label, value: i.value }))} />;
  // M14: what the Pricing Officer remembers from past emails (Rates › Rate memory).
  const memoryLine =
    roleKey === 'pricing_officer' && memory ? (
      <p className="meta">
        Rate memory: {memory.observed.toLocaleString('en-US')} rates observed ·{' '}
        {memory.confirmed.toLocaleString('en-US')} confirmed
        {memory.lastImportAt
          ? ` · last import ${shortDate(memory.lastImportAt, tz)}`
          : ' · no import yet'} ·{' '}
        <a href="/app/settings/rate-sheets?tab=memory" className="lnk">
          Rate memory
        </a>
      </p>
    ) : null;
  const examplesLine = (
    <p className="meta">
      {examples === 0
        ? 'No examples from edits yet.'
        : `${examples.toLocaleString('en-US')} ${examples === 1 ? 'example' : 'examples'} from your team's edits in use: examples apply right away, rules after you confirm them.`}
    </p>
  );
  const allRulesLink = (
    <a href={tabHref('learned')} className="lnk">
      All rules
    </a>
  );

  // ---------- Desktop ----------

  const overviewDesktop = (
    <>
      <Section title={monthTitle} action={todayLine}>
        <FactsStrip min={170} variant="big">
          {facts.map((f) => (
            <Fact key={f.label} label={f.label} value={f.value} note={f.note} />
          ))}
        </FactsStrip>
      </Section>
      <div className="detail-cols">
        <div className="detail-main">
          <Section title="Rules it learned from your team" action={allRulesLink}>
            {learnedRules.length === 0 ? learnedEmpty : <Panel>{ruleRows(4)}</Panel>}
          </Section>
          <Section
            title="Recent activity"
            action={
              <a href={tabHref('activity')} className="lnk">
                All activity
              </a>
            }
          >
            {activityList(false)}
          </Section>
        </div>
        {rateSheets || marginSection ? (
          <aside className="detail-aside" aria-label="What it works with">
            {rateSheets}
            {marginSection}
          </aside>
        ) : null}
      </div>
    </>
  );

  const rulesDesktop = (
    <div className="detail-cols">
      <div className="detail-main">
        <Section
          title="Rules it follows"
          action={
            <a href={rulesInfo.href} className="lnk">
              Change in Settings
            </a>
          }
        >
          {rulesItems}
        </Section>
      </div>
      {marginSection ? (
        <aside className="detail-aside" aria-label="Margins">
          {marginSection}
        </aside>
      ) : null}
    </div>
  );

  const learnedDesktop = (
    <Section title="What it learned from your team">
      <p className="meta">Corrections become rules after you confirm them.</p>
      {learnedRules.length === 0 ? learnedEmpty : <Panel>{ruleRows()}</Panel>}
      {examplesLine}
      {memoryLine}
    </Section>
  );

  const activityDesktop = (
    <Section title="Activity">
      {activityFilter}
      {activityList(true)}
      {olderLink}
    </Section>
  );

  const tabBody: Record<Tab, ReactNode> = {
    overview: overviewDesktop,
    rules: rulesDesktop,
    learned: learnedDesktop,
    activity: activityDesktop,
  };

  const settingsButton = hired ? (
    <Button href={rulesInfo.href} variant="secondary">
      {SETTINGS_LABEL[rulesInfo.href] ?? 'Settings'}
    </Button>
  ) : null;

  const desktop = (
    <>
      <header className="stack" style={{ gap: 12 }}>
        <Breadcrumbs items={[{ label: 'Crew', href: '/app/crew' }, { label: role.title }]} />
        <div className="detail-head">
          <div className="crew-head">
            <span className={cx('ico', 'crew-avatar', !hired && 'dashed')}>
              <CrewIcon role={roleKey} size={20} />
            </span>
            <div className="stack" style={{ gap: 4, minWidth: 0 }}>
              <h1 className="h1 detail-title">{role.title}</h1>
              <span className="page-sub crew-job">{profileLine(role.assists, role.job)}</span>
              {statusLine}
            </div>
          </div>
          <div className="crew-head-actions">
            {settingsButton}
            {modeSwitch(false)}
          </div>
        </div>
      </header>
      {hired ? (
        <>
          {proposalCards(false)}
          <Tabs
            label={`${role.title} sections`}
            value={tab}
            items={TABS.map((t) => ({
              id: t.id,
              label: t.label,
              href: tabHref(t.id),
              ...(t.id === 'learned' && learnedCount > 0 ? { count: learnedCount } : {}),
            }))}
          />
          {tabBody[tab]}
        </>
      ) : (
        notHiredBody
      )}
    </>
  );

  // ---------- Phone ----------

  const overviewPhone = (
    <>
      <Section title={monthTitle}>
        <dl className="facts trio">
          {facts.slice(0, 3).map((f) => (
            <div key={f.label}>
              <dt>{f.shortLabel}</dt>
              <dd className="num">{f.value}</dd>
            </div>
          ))}
        </dl>
        <span className="meta num">
          Today: {todayFigure.value} {todayFigure.label}
          {facts[3] ? ` · ${facts[3].value} ${facts[3].label.toLowerCase()}` : ''}
        </span>
      </Section>
      <Section
        title="Recent work"
        action={
          <a href={tabHref('activity')} className="lnk">
            All activity
          </a>
        }
      >
        <div className="group">
          {shown.length === 0 ? <div className="crew-act">No activity yet.</div> : null}
          {shown.map((e) => {
            const href = subjectHref(e);
            const body = (
              <>
                <span className="meta num">{activityWhen(e.createdAt, now, tz)}</span>
                <span className="crew-act-text">{e.summary}</span>
              </>
            );
            return href ? (
              <a key={e.id} href={href} className="crew-act">
                {body}
              </a>
            ) : (
              <div key={e.id} className="crew-act">
                {body}
              </div>
            );
          })}
          <a href={tabHref('learned')} className="crew-act">
            <span />
            <span className="crew-act-more">
              <span className="crew-act-text">
                {activeRules === 1 ? '1 active rule' : `${activeRules.toLocaleString('en-US')} active rules`}
              </span>
              <ChevronRight size={16} strokeWidth={1.8} aria-hidden="true" />
            </span>
          </a>
        </div>
      </Section>
      {rateSheets}
      <Section title="Status">
        {statusLine}
        {modeSwitch(true)}
      </Section>
    </>
  );

  const phoneTab: Record<Tab, ReactNode> = {
    overview: overviewPhone,
    rules: (
      <>
        <Section
          title="Rules it follows"
          action={
            <a href={rulesInfo.href} className="lnk">
              Settings
            </a>
          }
        >
          <Panel padded>{rulesItems}</Panel>
        </Section>
        {marginSection}
      </>
    ),
    learned: (
      <Section title="Learned from your team">
        <p className="meta">Corrections become rules after you confirm them.</p>
        {learnedRules.length === 0 ? learnedEmpty : <div className="group">{ruleRows()}</div>}
        {examplesLine}
        {memoryLine}
      </Section>
    ),
    activity: (
      <Section title="Activity">
        {activityFilter}
        {activityList(true)}
        {olderLink}
      </Section>
    ),
  };

  const phoneBody = (
    <>
      <h1 className="sr-only">{role.title}</h1>
      {hired ? (
        <>
          <Segmented
            label={`${role.title} sections`}
            value={tab}
            fullWidth
            options={TABS.map((t) => ({ value: t.id, label: t.short, href: tabHref(t.id) }))}
          />
          {proposalCards(true)}
          {phoneTab[tab]}
        </>
      ) : (
        <>
          {statusLine}
          {notHiredBody}
        </>
      )}
    </>
  );

  return (
    <AppScreen
      active="crew"
      mainClassName="tight"
      desktop={desktop}
      mobile={{
        title: role.title,
        subtitle: role.assists.charAt(0).toUpperCase() + role.assists.slice(1),
        back: { href: '/app/crew', label: 'Crew' },
        body: phoneBody,
      }}
    />
  );
}
