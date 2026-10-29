import 'server-only';
import { hasAtLeast } from '@marsa/core/roles';
import { localDateString, addDays, zonedTime } from '@marsa/core/time';
import { weekStartDate } from '@marsa/core/metrics';
import { isRoleInPackage } from '@marsa/core/crew';
import { formatMoney } from '@marsa/core/format';
import { excludedFromReminders } from '@marsa/core/collections';
import { costControlRepo, creditRepo, reportsRepo, tenantsRepo } from '@marsa/db';
import { Button, EmptyState, IconButton, Segmented, cx } from '@marsa/ui';
import { ChevronRight, Download, Info } from 'lucide-react';
import { notFound } from 'next/navigation';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../../_shell/screen';
import { SendReportButton, WriteReportButton } from '../forms';
import {
  earlierReports,
  minutesTable,
  periodSlug,
  reportView,
  sentenceCase,
  type EarlierReport,
  type ReportKind,
  type ReportView,
} from '../_lib/view';

// Weekly and monthly results (02 §2.12, design/screens/Reports and PhoneReports), from the stored report:
// the headline figures, tasks per day, the crew ranking, before and after Marsa, and the earlier reports.
// Kept beyond the design: the Chief of Staff's narrative in English or Arabic (D30), the hours estimate's
// minutes table, the Cost Controller's recovered costs and the Credit Controller's customers left to a
// person, and on the phone "Send to owner" at the end.

/** The phone's shorter measure names (design/screens/PhoneReports). */
const PHONE_LABELS: Record<string, string> = {
  medianFirstReply: 'Median first reply',
  answeredSameDayPercent: 'Answered same day',
  followedUpPercent: 'Quotes followed up',
  documentErrorsCaught: 'Document errors caught',
  invoicesCheckedPercent: 'Invoices checked line by line',
};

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

function Bars({ view, kind, phone = false }: { view: ReportView; kind: ReportKind; phone?: boolean }) {
  const style = { ['--rp-days' as string]: String(view.bars.length) };
  const month = kind === 'month';
  return (
    <div role="img" aria-label={`Tasks per day: ${view.bars.map((b) => `${b.label} ${b.value}`).join(', ')}`}>
      <div className={cx('rp-bars', month && 'month', phone && 'phone')} style={style}>
        {view.bars.map((b, i) => (
          <div key={i} className={cx('rp-bar', b.top && 'top')} title={`${b.label}: ${b.value}`}>
            <span aria-hidden="true">{b.value}</span>
            <i style={{ ['--h' as string]: String(b.percent > 0 ? Math.max(b.percent, 2) : 0) }} />
          </div>
        ))}
      </div>
      <div className={cx('rp-days', month && 'month', phone && 'phone')} style={style} aria-hidden="true">
        {view.bars.map((b, i) => (
          <span key={i}>{month && i % 5 !== 0 ? '' : b.label}</span>
        ))}
      </div>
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
        <Info size={13} strokeWidth={2} aria-hidden="true" />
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

function Narrative({ view, lang }: { view: ReportView; lang: 'en' | 'ar' }) {
  if (!view.narrative) return null;
  const n = view.narrative[lang];
  return (
    <div className="rp-narrative" dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang}>
      <p className="rp-narrative-head">{n.headline}</p>
      {n.paragraphs.map((p, i) => (
        <p key={i}>{p}</p>
      ))}
    </div>
  );
}

function Earlier({ items }: { items: EarlierReport[] }) {
  return (
    <section className="rp-earlier" aria-label="Earlier reports">
      <h2 className="h2">Earlier reports</h2>
      <ul>
        {items.map((r) => (
          <li key={r.href}>
            <a href={r.href} className="rp-prev">
              <span>{r.title}</span>
              <span className="meta">{r.meta}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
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
  const [tenant, rules, now, weeks, months] = await Promise.all([
    tenantsRepo.getTenant(scope),
    tenantsRepo.getRules(scope),
    businessNow(scope),
    reportsRepo.listReports(scope, 'week', 8),
    reportsRepo.listReports(scope, 'month', 4),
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
  const kindTitle = kind === 'week' ? 'Weekly results' : 'Monthly results';
  const phoneTitle = kind === 'week' ? 'Weekly report' : 'Monthly report';
  const kindSwitch = (fullWidth = false) => (
    <Segmented
      label="Period"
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
      <EmptyState
        className="panel"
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
              slug={periodSlug(kind, lastStart)}
              label="Write it now"
            />
          ) : undefined
        }
      >
        Your Chief of Staff writes it from the crew&apos;s work, compared with the numbers measured during your
        diagnostic.
      </EmptyState>
    );
    return (
      <AppScreen
        active="reports"
        mainClassName="reports"
        desktop={
          <>
            <header className="page-head">
              <div className="page-head-text">
                <span className="meta">{kindTitle} · written by your Chief of Staff</span>
                <h1 className="h1">Reports</h1>
              </div>
              <div className="page-actions">{kindSwitch()}</div>
            </header>
            {empty}
          </>
        }
        mobile={{
          title: phoneTitle,
          back: { href: '/app/more', label: 'More' },
          body: (
            <>
              <h1 className="sr-only">Reports</h1>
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
  const slug = periodSlug(kind, report.periodStart);
  const base = `/app/reports/${slug}`;
  const pdf = `${base}/pdf`;
  const baselineFrom = typeof report.metrics.baselineFrom === 'string' ? report.metrics.baselineFrom : null;
  const sub = view.baselineText
    ? `Compared with the numbers we measured during your diagnostic, ${view.baselineText}.`
    : baselineFrom
      ? `Compared with the numbers we measured during your diagnostic in ${MONTHS[Number(baselineFrom.slice(5, 7)) - 1]}.`
      : 'No diagnostic numbers yet: each measure is shown as it is now.';
  const periodWord = kind === 'week' ? 'This week' : 'This month';
  const earlier = earlierReports([...weeks, ...months], report, tenant.timezone);
  const hoursLines = minutesTable(rules.timeSaved.minutesPerTask);
  const recoveredText = recovered !== null ? formatMoney(recovered, tenant.currency) : null;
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
  const narrative = view.narrative ? (
    <section className="rp-section" aria-label="From your Chief of Staff">
      <div className="rp-section-head">
        <h2 className="h2">From your Chief of Staff</h2>
        {langSwitch}
      </div>
      <Narrative view={view} lang={lang} />
    </section>
  ) : null;
  const keptOutList = (
    <ul className="group rp-kept">
      {keptOut.map((c) => (
        <li key={c.name} className="cell">
          <span className="rp-kept-name">{c.name}</span>
          <span className="meta num">{keptOutLine(c)}</span>
        </li>
      ))}
    </ul>
  );

  const desktop = (
    <>
      <header className="page-head">
        <div className="page-head-text">
          <span className="meta">{kindTitle} · written by your Chief of Staff</span>
          <h1 className="h1">{view.label}</h1>
          <p className="page-sub">{sub}</p>
        </div>
        <div className="page-actions">
          {kindSwitch()}
          {canAct ? (
            <SendReportButton kind={kind} start={report.periodStart} slug={slug} actingAs={actingAs} />
          ) : null}
          <Button href={pdf} variant="primary" download>
            <Download size={14} strokeWidth={1.8} aria-hidden="true" />
            Download PDF
          </Button>
        </div>
      </header>

      <section className="rp-kpis" aria-label={periodWord}>
        <div>
          <b className="num">{view.tasks}</b>
          <span>tasks handled by the crew</span>
        </div>
        <div>
          <b className="num">{view.hours}</b>
          <span>
            of staff time freed (estimated) <HoursInfo id="hours-desktop" lines={hoursLines} />
          </span>
        </div>
        <div>
          <b className="num">{view.caught}</b>
          <span>in errors caught before payment</span>
        </div>
        {recoveredText ? (
          <div>
            <b className="num">{recoveredText}</b>
            <span>unbilled costs recovered</span>
          </div>
        ) : null}
      </section>

      <div className="rp-charts">
        <section className="rp-section" aria-label="Tasks per day">
          <h2 className="h2">Tasks per day</h2>
          <Bars view={view} kind={kind} />
        </section>
        <section className="rp-section" aria-label="By crew member">
          <h2 className="h2">By crew member</h2>
          <div>
            {view.crew.map((c) => (
              <div key={c.name} className={cx('rp-hb', c.muted && 'muted')}>
                <span>{c.name}</span>
                <i style={{ width: `${c.percent}%` }} aria-hidden="true" />
                <span className="num">{c.value}</span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {view.table.length ? (
        <section className="rp-section" aria-label="Before and after Marsa">
          <div className="rp-section-head baseline">
            <h2 className="h2">Before and after Marsa</h2>
            {view.baselineText ? (
              <span className="meta">
                &quot;Before&quot; was measured during your diagnostic, {view.baselineText}
              </span>
            ) : null}
          </div>
          <div className="panel tbl-wrap" tabIndex={0}>
            <table className="tbl rp-tbl">
              <caption className="sr-only">Before and after Marsa</caption>
              <thead>
                <tr>
                  <th scope="col">Measure</th>
                  <th scope="col">Before</th>
                  <th scope="col">{periodWord}</th>
                  <th scope="col">Change</th>
                </tr>
              </thead>
              <tbody>
                {view.table.map((r) => (
                  <tr key={r.key}>
                    <th scope="row">{r.label}</th>
                    <td className="num">{sentenceCase(r.before)}</td>
                    <td className="num rp-now">{r.now}</td>
                    <td className={cx('rp-change', r.better || r.change === 'new' ? 'c-ok' : 'c-warn')}>
                      {r.change ? sentenceCase(r.change) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {narrative}

      {keptOut.length ? (
        <section className="rp-section narrow" aria-label="Not reminded automatically">
          <h2 className="h2">Not reminded automatically</h2>
          <p className="meta">You asked the Credit Controller to leave these customers to you. Overdue today:</p>
          {keptOutList}
        </section>
      ) : null}

      {earlier.length ? <Earlier items={earlier} /> : null}
    </>
  );

  const phone = (
    <>
      <h1 className="sr-only">{view.label}</h1>
      <section className="rp-p-head" aria-label={periodWord}>
        <span className="meta">Your crew handled</span>
        <span className="rp-p-tasks num">{view.tasks} tasks</span>
        <div className="rp-p-lines">
          <span className="num">
            {view.hours} of staff time freed <span className="meta">(estimated)</span>{' '}
            <HoursInfo id="hours-phone" lines={hoursLines} />
          </span>
          <span className="num">{view.caught} in errors caught before payment</span>
          {recoveredText ? <span className="num">{recoveredText} of unbilled costs recovered</span> : null}
        </div>
      </section>

      <section className="group rp-p-bars" aria-label="Tasks per day">
        <span className="meta">Tasks per day</span>
        <Bars view={view} kind={kind} phone />
      </section>

      {view.table.length ? (
        <section className="stack rp-p-section" aria-label="Before and after Marsa">
          <h2 className="h2">Before and after Marsa</h2>
          <ul className="group">
            {view.table.map((r) => (
              <li key={r.key} className="rp-ba">
                <span className="rp-ba-label">{PHONE_LABELS[r.key] ?? r.label}</span>
                <span className="num">
                  <span className="meta">{sentenceCase(r.before)} →</span> <strong>{r.now}</strong>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {view.narrative ? (
        <section className="stack rp-p-section" aria-label="From your Chief of Staff">
          <h2 className="h2">From your Chief of Staff</h2>
          {langSwitch}
          <div className="group rp-p-narrative">
            <Narrative view={view} lang={lang} />
          </div>
        </section>
      ) : null}

      {keptOut.length ? (
        <section className="stack rp-p-section" aria-label="Not reminded automatically">
          <h2 className="h2">Not reminded automatically</h2>
          {keptOutList}
        </section>
      ) : null}

      {earlier.length ? (
        <section className="stack rp-p-section" aria-label="Earlier reports">
          <h2 className="h2">Earlier reports</h2>
          <ul className="group">
            {earlier.map((r) => (
              <li key={r.href}>
                <a href={r.href} className="cell">
                  <span className="rp-cell-title">{r.short}</span>
                  <span className="meta">{r.shortMeta}</span>
                  <ChevronRight size={16} strokeWidth={2} aria-hidden="true" className="chev" />
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {canAct ? (
        <SendReportButton kind={kind} start={report.periodStart} slug={slug} actingAs={actingAs} block />
      ) : null}
    </>
  );

  return (
    <AppScreen
      active="reports"
      mainClassName="reports"
      desktop={desktop}
      mobile={{
        title: phoneTitle,
        subtitle: view.label,
        // Reports opens from More on a phone: back to it, no tab bar (as Quotes, Customers and Crew).
        back: { href: '/app/more', label: 'More' },
        actions: (
          <IconButton
            touch
            label="Download PDF"
            icon={<Download size={19} strokeWidth={1.8} aria-hidden="true" />}
            href={pdf}
            download
          />
        ),
        body: phone,
      }}
    />
  );
}
