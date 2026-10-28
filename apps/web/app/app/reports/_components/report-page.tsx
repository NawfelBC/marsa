import 'server-only';
import { hasAtLeast } from '@marsa/core/roles';
import { localDateString, addDays, isoWeek, zonedTime } from '@marsa/core/time';
import { weekStartDate } from '@marsa/core/metrics';
import { isRoleInPackage } from '@marsa/core/crew';
import { formatMoney } from '@marsa/core/format';
import { excludedFromReminders } from '@marsa/core/collections';
import { costControlRepo, creditRepo, reportsRepo, tenantsRepo } from '@marsa/db';
import {
  Card,
  Cell,
  Chip,
  DataTable,
  Download,
  EmptyState,
  GroupedList,
  Info,
  MobileSection,
  Progress,
  Segmented,
  Stack,
  type Column,
} from '@marsa/ui/legacy';
import type { BeforeAfterRow } from '@marsa/core/reports';
import { notFound } from 'next/navigation';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../../_shell/screen';
import { SendReportButton, WriteReportButton } from '../forms';

/** The phone's shorter measure names (Reports mockup, phone). */
const MOBILE_LABELS: Record<string, string> = {
  medianFirstReply: 'Median first reply to a quote',
  answeredSameDayPercent: 'Quotes answered same day',
  followedUpPercent: 'Quotes followed up',
  documentErrorsCaught: 'Document errors caught',
  invoicesCheckedPercent: 'Invoices checked line by line',
};
import { minutesTable, periodSlug, reportView, type ReportKind, type ReportView } from '../_lib/view';

// Weekly and monthly results (02 §2.12, Reports mockup), from the stored report: the headline figures,
// tasks per day, the crew ranking, before and after Marsa, and the Chief of Staff's narrative in English
// or Arabic (D30). Download PDF and Send to owner on WhatsApp.

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function Bars({ view, kind }: { view: ReportView; kind: ReportKind }) {
  const style = { ['--rp-days' as string]: String(view.bars.length) };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <span style={{ fontSize: 13, color: 'var(--text-2)', fontWeight: 600 }}>Tasks per day</span>
      <div
        className={`rp-bars${kind === 'month' ? ' is-month' : ''}`}
        style={style}
        role="img"
        aria-label={`Tasks per day: ${view.bars.map((b) => `${b.label} ${b.value}`).join(', ')}`}
      >
        {view.bars.map((b, i) => (
          <div key={i} className={`rp-bar${b.top ? ' is-top' : ''}`} title={`${b.label}: ${b.value}`}>
            <span aria-hidden="true">{b.value}</span>
            <i style={{ height: `${Math.max(b.percent, b.percent > 0 ? 2 : 0)}%` }} />
          </div>
        ))}
      </div>
      <div className={`rp-days${kind === 'month' ? ' is-month' : ''}`} style={style} aria-hidden="true">
        {view.bars.map((b, i) => (
          <span key={i}>{kind === 'month' && i % 5 !== 0 ? '' : b.label}</span>
        ))}
      </div>
    </div>
  );
}

function CrewBars({ view }: { view: ReportView }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {view.crew.map((c) => (
        <div key={c.name} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
            <span>{c.name}</span>
            <span className="m-num" style={{ fontWeight: 700 }}>
              {c.value}
            </span>
          </div>
          <Progress thin value={c.percent} label={`${c.name}: ${c.value} tasks`} />
        </div>
      ))}
    </div>
  );
}

const chip = (r: BeforeAfterRow) =>
  r.change ? <Chip tone={r.change === 'new' ? 'info' : r.better ? 'ok' : 'warn'}>{r.change}</Chip> : null;

function Narrative({ view, lang }: { view: ReportView; lang: 'en' | 'ar' }) {
  if (!view.narrative) return null;
  const n = view.narrative[lang];
  return (
    <div
      className="rp-narrative"
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
      lang={lang}
      style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
    >
      <p style={{ color: 'var(--text)', fontWeight: 650, fontSize: 15 }}>{n.headline}</p>
      {n.paragraphs.map((p, i) => (
        <p key={i}>{p}</p>
      ))}
    </div>
  );
}

/** How "~N h" is estimated: the minutes-per-task table, on hover or keyboard focus (02 §2.12). */
function HoursInfo({ id, lines }: { id: string; lines: string[] }) {
  return (
    <span className="rp-tip">
      <button
        type="button"
        className="rp-tip-btn"
        aria-label="How the hours are estimated"
        aria-describedby={id}
      >
        <Info size={14} strokeWidth={2} aria-hidden="true" />
      </button>
      <span role="tooltip" id={id} className="rp-tip-pop">
        <strong>Minutes saved per task</strong>
        {lines.map((l) => (
          <span key={l}>{l}</span>
        ))}
      </span>
    </span>
  );
}

export async function ReportPage({
  period,
  kind: wantedKind,
  lang,
}: {
  period: { kind: ReportKind; start: string } | null;
  kind: ReportKind;
  lang: 'en' | 'ar';
}) {
  const { scope, user } = await requireAppUser('/app/reports');
  const kind = period?.kind ?? wantedKind;
  const [tenant, rules, now, list] = await Promise.all([
    tenantsRepo.getTenant(scope),
    tenantsRepo.getRules(scope),
    businessNow(scope),
    reportsRepo.listReports(scope, kind, 8),
  ]);
  const report = period
    ? await reportsRepo.getReport(scope, { periodKind: period.kind, periodStart: period.start })
    : await reportsRepo.latestReport(scope, kind);
  if (period && !report) notFound();
  const actingAs = user.operator ? user.name : null;
  const canAct = hasAtLeast(user.role, 'manager');
  const today = localDateString(now, tenant.timezone);
  // The period the Chief of Staff would write next: the last full week, or last month.
  const lastStart =
    kind === 'week'
      ? addDays(weekStartDate(today), -7)
      : `${addDays(`${today.slice(0, 8)}01`, -1).slice(0, 8)}01`;
  const slugOf = (start: string) => periodSlug(kind, start);
  const kindTitle = kind === 'week' ? 'Weekly results' : 'Monthly results';
  const kindSwitch = (fullWidth = false) => (
    <Segmented
      label="Report"
      value={kind}
      fullWidth={fullWidth}
      options={[
        { value: 'week', label: 'Weekly', href: '/app/reports' },
        { value: 'month', label: 'Monthly', href: '/app/reports?kind=month' },
      ]}
    />
  );

  if (!report) {
    const empty = (
      <Card>
        <EmptyState
          title={
            kind === 'week'
              ? 'The first weekly report arrives on Monday at 06:00'
              : 'The first monthly report arrives on the 1st at 06:00'
          }
          action={
            canAct ? (
              <WriteReportButton
                kind={kind}
                start={lastStart}
                slug={slugOf(lastStart)}
                label="Write it now"
              />
            ) : undefined
          }
        >
          Your Chief of Staff writes it from the crew&apos;s work, compared with the numbers measured during
          your diagnostic.
        </EmptyState>
      </Card>
    );
    return (
      <AppScreen
        active="reports"
        desktop={
          <>
            <div className="m-head" style={{ alignItems: 'flex-end' }}>
              <Stack gap={6}>
                <span className="m-eyebrow">{kindTitle} · written by your Chief of Staff</span>
                <h1 className="m-h1">Reports</h1>
              </Stack>
              {kindSwitch()}
            </div>
            {empty}
          </>
        }
        mobile={{
          title: kindTitle,
          subtitle: 'Written by your Chief of Staff',
          back: { href: '/app/more', label: 'Back' },
          tabBar: true,
          body: (
            <>
              {kindSwitch(true)}
              {empty}
            </>
          ),
        }}
      />
    );
  }

  const view = reportView(report, tenant.currency);
  // The Cost Controller's month (02 §3.10 UI): the unbilled costs billed on after its proposals.
  const recovered =
    report.periodKind === 'month' && isRoleInPackage('cost_controller', tenant.package)
      ? await costControlRepo.unbilledRecovered(
          scope,
          zonedTime(report.periodStart, '00:00', tenant.timezone),
          zonedTime(addDays(report.periodEnd, 1), '00:00', tenant.timezone),
        )
      : null;
  // Customers the Credit Controller leaves alone ("no automatic reminders"): listed so a person follows
  // them up (02 §3.11). As they stand today, not as of the period.
  const keptOut = isRoleInPackage('credit_controller', tenant.package)
    ? excludedFromReminders(await creditRepo.customersOwing(scope), today)
    : [];
  const keptOutLine = (c: (typeof keptOut)[number]) =>
    `${c.overdue.map((o) => formatMoney(o.minor, o.currency)).join(' + ')} overdue on ${c.invoices === 1 ? '1 invoice' : `${c.invoices} invoices`}`;
  const slug = slugOf(report.periodStart);
  const base = `/app/reports/${slug}`;
  const baselineFrom = typeof report.metrics.baselineFrom === 'string' ? report.metrics.baselineFrom : null;
  const sub = baselineFrom
    ? `Compared with the numbers we measured during your diagnostic in ${MONTHS[Number(baselineFrom.slice(5, 7)) - 1]}.`
    : 'No diagnostic numbers yet: each measure is shown as it is now.';
  const [weekTitle, range] = view.label.includes(' · ') ? view.label.split(' · ') : [view.label, null];
  const periodWord = kind === 'week' ? 'This week' : 'This month';
  const langSwitch = view.narrative ? (
    <Segmented
      label="Language"
      value={lang}
      options={[
        { value: 'en', label: 'English', href: base },
        { value: 'ar', label: 'العربية', href: `${base}?lang=ar` },
      ]}
    />
  ) : null;
  const columns: Column<BeforeAfterRow>[] = [
    { key: 'measure', header: 'Measure', render: (r) => r.label },
    { key: 'before', header: 'Before', align: 'right', render: (r) => r.before },
    {
      key: 'now',
      header: kind === 'week' ? 'This week' : 'This month',
      align: 'right',
      render: (r) => <span style={{ color: 'var(--text)', fontWeight: 800 }}>{r.now}</span>,
    },
    { key: 'change', header: 'Change', render: chip },
  ];
  const earlier = list.filter((r) => r.periodStart !== report.periodStart).slice(0, 6);
  const earlierNav = earlier.length ? (
    <nav className="m-cluster" style={{ gap: 8 }} aria-label="Earlier reports">
      <span className="m-meta">Earlier:</span>
      {earlier.map((r) => (
        <a
          key={r.id}
          href={`/app/reports/${slugOf(r.periodStart)}`}
          style={{ fontSize: 13, fontWeight: 700 }}
        >
          {kind === 'week'
            ? `Week ${isoWeek(r.periodStart).week}`
            : `${MONTHS[Number(r.periodStart.slice(5, 7)) - 1]} ${r.periodStart.slice(0, 4)}`}
        </a>
      ))}
    </nav>
  ) : null;
  const send = canAct ? (
    <SendReportButton kind={kind} start={report.periodStart} slug={slug} actingAs={actingAs} />
  ) : null;

  const desktop = (
    <>
      <div className="m-head" style={{ alignItems: 'flex-end' }}>
        <Stack gap={6}>
          <span className="m-eyebrow">{kindTitle} · written by your Chief of Staff</span>
          <h1 className="m-h1">{view.label}</h1>
          <p className="m-sub">{sub}</p>
        </Stack>
        <div className="m-cluster" style={{ gap: 8 }}>
          {kindSwitch()}
          <a className="m-btn m-btn--secondary m-btn--lg" href={`${base}/pdf`} download>
            Download PDF
          </a>
          {send}
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
        <Card
          as="section"
          glow
          aria-label="Headline"
          className="m-span-2"
          style={{ display: 'flex', flexDirection: 'column', gap: 22 }}
        >
          <span className="m-h3">{periodWord}</span>
          <div style={{ display: 'flex', gap: 40, flexWrap: 'wrap' }}>
            <div className="m-stat">
              <span className="m-stat-value" style={{ fontSize: 52 }}>
                {view.tasks}
              </span>
              <span style={{ fontSize: 13.5, color: 'var(--text-2)' }}>tasks handled by the crew</span>
            </div>
            <div className="m-stat">
              <span className="m-stat-value" style={{ fontSize: 52 }}>
                {view.hours}
              </span>
              <span style={{ fontSize: 13.5, color: 'var(--text-2)' }}>
                of staff time freed, estimated{' '}
                <HoursInfo id="hours-desktop" lines={minutesTable(rules.timeSaved.minutesPerTask)} />
              </span>
            </div>
            <div className="m-stat">
              <span className="m-stat-value" style={{ fontSize: 52, color: 'var(--accent-text)' }}>
                {view.caught}
              </span>
              <span style={{ fontSize: 13.5, color: 'var(--text-2)' }}>in errors caught before payment</span>
            </div>
            {recovered !== null ? (
              <div className="m-stat">
                <span className="m-stat-value" style={{ fontSize: 52 }}>
                  {formatMoney(recovered, tenant.currency)}
                </span>
                <span style={{ fontSize: 13.5, color: 'var(--text-2)' }}>unbilled costs recovered</span>
              </div>
            ) : null}
          </div>
          <Bars view={view} kind={kind} />
        </Card>
        <Card
          as="section"
          aria-label="By crew member"
          style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          <h2 className="m-h2">By crew member</h2>
          <CrewBars view={view} />
        </Card>
      </div>
      {keptOut.length ? (
        <Card
          as="section"
          aria-label="Not reminded automatically"
          style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
        >
          <h2 className="m-h2">Not reminded automatically</h2>
          <p className="m-desc">
            You asked the Credit Controller to leave these customers to you. Overdue today:
          </p>
          {keptOut.map((c) => (
            <div key={c.name} className="m-row">
              <div className="m-row-main">
                <span className="m-title" style={{ fontSize: 14 }}>
                  {c.name}
                </span>
                <span className="m-desc">{keptOutLine(c)}</span>
              </div>
            </div>
          ))}
        </Card>
      ) : null}
      {view.narrative ? (
        <Card
          as="section"
          aria-label="From your Chief of Staff"
          style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          <div className="m-head">
            <h2 className="m-h2">From your Chief of Staff</h2>
            {langSwitch}
          </div>
          <Narrative view={view} lang={lang} />
        </Card>
      ) : null}
      {view.table.length ? (
        <Card
          as="section"
          aria-label="Before and after"
          style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          <div className="m-head">
            <h2 className="m-h2">Before and after Marsa</h2>
            {view.baselineText ? (
              <span style={{ fontSize: 12.5, color: 'var(--faint)' }}>
                &quot;Before&quot; = measured during your diagnostic, {view.baselineText}
              </span>
            ) : null}
          </div>
          <DataTable
            caption="Before and after Marsa"
            rows={view.table}
            rowKey={(r) => r.key}
            columns={columns}
          />
        </Card>
      ) : null}
      {earlierNav}
    </>
  );

  const mobile = (
    <>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {range ? <span className="mm-meta">{range}</span> : null}
        <h1 className="mm-h1">{weekTitle}</h1>
        <p className="mm-sub" style={{ margin: 0 }}>
          {sub}
        </p>
      </div>
      {kindSwitch(true)}
      <section
        className="mm-card mm-card--glow"
        aria-label="Headline"
        style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
      >
        <span className="mm-title">{periodWord}</span>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span
            className="m-num"
            style={{ fontSize: 52, fontWeight: 650, letterSpacing: '-0.03em', lineHeight: 1.05 }}
          >
            {view.tasks}
          </span>
          <span className="mm-desc">tasks handled by the crew</span>
        </div>
        <Bars view={view} kind={kind} />
      </section>
      <div className="mm-grid2">
        <div className="mm-stat">
          <span className="mm-stat-label">Staff time freed</span>
          <span className="mm-stat-value">{view.hours}</span>
          <span className="mm-stat-note">
            estimated <HoursInfo id="hours-mobile" lines={minutesTable(rules.timeSaved.minutesPerTask)} />
          </span>
        </div>
        <div className="mm-stat">
          <span className="mm-stat-label">Errors caught</span>
          <span className="mm-stat-value" style={{ color: 'var(--accent-text)' }}>
            {view.caught}
          </span>
          <span className="mm-stat-note">before payment</span>
        </div>
        {recovered !== null ? (
          <div className="mm-stat">
            <span className="mm-stat-label">Unbilled costs</span>
            <span className="mm-stat-value">{formatMoney(recovered, tenant.currency)}</span>
            <span className="mm-stat-note">recovered</span>
          </div>
        ) : null}
      </div>
      {view.table.length ? (
        <MobileSection title="Before and after Marsa">
          {view.baselineText ? (
            <span className="mm-meta" style={{ marginTop: -6 }}>
              &quot;Before&quot; = measured during your diagnostic, {view.baselineText}
            </span>
          ) : null}
          <GroupedList label="Before and after Marsa">
            {view.table.map((r) => (
              <Cell
                key={r.key}
                title={MOBILE_LABELS[r.key] ?? r.label}
                desc={
                  <>
                    {r.before} → <strong style={{ color: 'var(--text)' }}>{r.now}</strong>
                  </>
                }
                value={chip(r.change === 'all of them' ? { ...r, change: 'all' } : r)}
              />
            ))}
          </GroupedList>
        </MobileSection>
      ) : null}
      <MobileSection title="By crew member" link={{ href: '/app/crew', label: 'Crew' }}>
        <div className="mm-card">
          <CrewBars view={view} />
        </div>
      </MobileSection>
      {view.narrative ? (
        <MobileSection title="From your Chief of Staff">
          {langSwitch}
          <div className="mm-card">
            <Narrative view={view} lang={lang} />
          </div>
        </MobileSection>
      ) : null}
      {keptOut.length ? (
        <MobileSection title="Not reminded automatically">
          <GroupedList label="Customers left to you">
            {keptOut.map((c) => (
              <Cell key={c.name} title={c.name} desc={keptOutLine(c)} />
            ))}
          </GroupedList>
        </MobileSection>
      ) : null}
      {canAct ? (
        <SendReportButton kind={kind} start={report.periodStart} slug={slug} actingAs={actingAs} block />
      ) : null}
    </>
  );

  return (
    <AppScreen
      active="reports"
      desktop={desktop}
      mobile={{
        title: kindTitle,
        subtitle: 'Written by your Chief of Staff',
        back: { href: '/app/more', label: 'Back' },
        tabBar: true,
        actions: (
          <a className="mm-ib" href={`${base}/pdf`} download aria-label="Download PDF">
            <Download size={18} strokeWidth={1.8} aria-hidden="true" />
          </a>
        ),
        body: mobile,
      }}
    />
  );
}
