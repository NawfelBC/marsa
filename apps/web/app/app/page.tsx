import { CREW } from '@marsa/core/crew';
import { formatMoney } from '@marsa/core/format';
import {
  deltaPercent,
  formatDuration,
  greeting,
  localDay,
  longDate,
  periodSoFar,
  previousPeriod,
  untilReal,
  weekdayName,
  type PeriodKind,
} from '@marsa/core/metrics';
import { modeLabel, routeLabel } from '@marsa/core/shipments';
import { inboxRepo, metrics, shipmentViewsRepo, tenantsRepo } from '@marsa/db';
import { crewOfJob } from '@marsa/jobs';
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  Kbd,
  Notice,
  Panel,
  Progress,
  Section,
  Segmented,
  StatusDot,
} from '@marsa/ui';
import { Inbox, LayoutGrid, Plug } from 'lucide-react';
import type { Metadata } from 'next';
import { clock } from '@/lib/server';
import { AutoRefresh } from '../_components/auto-refresh';
import {
  ActivityList,
  ChaseGroupItem,
  ChaseGroupRow,
  DecisionItem,
  DecisionRow,
  groupChases,
} from './_components/decisions';
import { KeyShortcut } from './_components/key-shortcut';
import { dotTone } from './_components/tones';
import { shellData } from './_shell/data';
import { AppScreen } from './_shell/screen';

export const metadata: Metadata = { title: 'Home' };

// Home (design/screens/Main, PhoneHome): what needs a person first and one dark button to start, then the
// shipments needing attention, today's figures and the crew's latest work.

const PERIOD: Record<PeriodKind, { title: string; tasks: (start: string) => string; vs: string }> = {
  today: { title: 'Today', tasks: (start) => `Tasks handled since ${start}`, vs: '' },
  week: { title: 'This week', tasks: () => 'Tasks handled this week', vs: 'vs last week' },
  month: { title: 'This month', tasks: () => 'Tasks handled this month', vs: 'vs last month' },
};

/** How many decision rows Home shows before "N more". */
const WAITING_ROWS = 5;
/** How many of the rest "N more" names, so the link stays one line however long the queue gets. */
const MORE_NAMED = 2;

function money(minor: number, currency: string) {
  return formatMoney(minor, currency, { decimals: 'auto' });
}

const count = (n: number) => n.toLocaleString('en-US');

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const period: PeriodKind = params.period === 'week' || params.period === 'month' ? params.period : 'today';
  const { user, scope, tenant, rules, pending, now } = await shellData();
  const tz = tenant.timezone;
  const workdayStart = rules.general.workdayStart;

  // The comparison period keeps the demo clock's length; the counts so far also take in live rows (B159).
  const elapsed = periodSoFar(period, now, tz, workdayStart);
  const realNow = clock.now();
  const outputPeriod = untilReal(elapsed, realNow);
  const todayFromWorkday = untilReal(periodSoFar('today', now, tz, workdayStart), realNow);
  const day = untilReal(localDay(now, tz), realNow);
  const [
    tasks,
    tasksBefore,
    tasksToday,
    edits,
    quotes,
    checked,
    activity,
    attention,
    troubled,
    unsure,
    hours,
    controllerMode,
  ] = await Promise.all([
    metrics.tasksHandled(scope, outputPeriod),
    metrics.tasksHandled(scope, previousPeriod(period, elapsed, tz)),
    metrics.tasksHandled(scope, todayFromWorkday),
    metrics.approvedWithoutEdits(scope, period === 'today' ? day : outputPeriod),
    metrics.quoteRequestStats(scope, day),
    metrics.checkedStats(scope, day),
    metrics.latestCrewActivity(scope, 6, now),
    shipmentViewsRepo.needingAttention(scope, { now, timeZone: tz }),
    metrics.crewNeedingAttention(scope, now, crewOfJob),
    inboxRepo.needsReviewCount(scope),
    metrics.hoursSaved(scope, outputPeriod, rules.timeSaved.minutesPerTask),
    tenantsRepo.crewMode(scope, 'shipment_controller'),
  ]);

  const firstName = user.name.split(' ')[0];
  const pendingCount = pending.length;
  const entries = groupChases(pending);
  const waiting = entries.slice(0, WAITING_ROWS);
  const more = entries.slice(WAITING_ROWS);
  // The grouped chases send in one go only where the queue's bulk approval would take them (02 §2.5.3);
  // an operator acting as a user confirms each decision on its own screen (07 §4.8).
  const canSendAll =
    rules.approvals.bulkApproveKinds.includes('send_chase') && controllerMode === 'normal' && !user.operator;
  const delta = deltaPercent(tasks, tasksBefore);
  const vs = period === 'today' ? `vs last ${weekdayName(now, tz)}` : PERIOD[period].vs;
  const editsPercent = edits.percent;
  const checkedTotal = checked.documents + checked.invoices;
  const decisionWords =
    pendingCount === 0
      ? 'Nothing needs your decision.'
      : `${count(pendingCount)} ${pendingCount === 1 ? 'needs' : 'need'} your decision.`;
  const nothingYet =
    tasksToday === 0 && attention.length === 0 && pendingCount === 0 && activity.length === 0 && unsure === 0;
  const firstDecision = pendingCount > 0 ? '/app/approvals' : null;
  const median = quotes.medianFirstReplySeconds;

  // Crew members whose job failed in the last 30 minutes (02 §2.4) and emails the Operations Coordinator
  // could not place (06 §8.3): both need a person, so they lead the page as notices.
  const notices = (
    <>
      {troubled.length > 0 ? (
        <Notice
          icon={<LayoutGrid size={15} strokeWidth={1.8} aria-hidden />}
          tone="warn"
          title={
            troubled.length === 1
              ? '1 crew member needs attention'
              : `${troubled.length} crew members need attention`
          }
          actions={
            <Button size="sm" href="/app/crew">
              Open Crew
            </Button>
          }
        />
      ) : null}
      {unsure > 0 ? (
        <Notice
          icon={<Inbox size={15} strokeWidth={1.8} aria-hidden />}
          tone="warn"
          title={`Operations Coordinator is unsure about ${unsure === 1 ? '1 email' : `${unsure} emails`}`}
          actions={
            <Button size="sm" href="/app/inbox?view=review">
              Sort them in Inbox
            </Button>
          }
        />
      ) : null}
    </>
  );
  const connectMailbox = (
    <Panel>
      <EmptyState
        icon={<Plug size={18} strokeWidth={1.8} aria-hidden />}
        title="Your crew starts working as soon as your mailbox is connected"
        action={
          <Button variant="primary" size="sm" href="/app/settings/connections">
            Connect a mailbox
          </Button>
        }
      >
        Emails, documents and quote requests will appear here, with what needs your decision.
      </EmptyState>
    </Panel>
  );

  const desktop = (
    <>
      {firstDecision ? <KeyShortcut letter="r" href={firstDecision} /> : null}
      <header className="page-head">
        <div className="page-head-text">
          <span className="meta">{longDate(now, tz)}</span>
          <h1 className="h1">{`${greeting(now, tz)}, ${firstName}`}</h1>
          <p className="page-sub">
            Your crew handled <strong className="num">{count(tasksToday)} tasks</strong> since {workdayStart}.{' '}
            <strong>{decisionWords}</strong>
          </p>
        </div>
        {firstDecision ? (
          <Button variant="primary" size="lg" href={firstDecision} aria-keyshortcuts="R">
            Start reviewing
            <span aria-hidden="true">
              <Kbd>R</Kbd>
            </span>
          </Button>
        ) : null}
      </header>
      {notices}
      {nothingYet ? connectMailbox : null}
      <div className="home-cols">
        <div className="home-main">
          <Section
            title="Waiting for you"
            count={pendingCount}
            action={
              <a href="/app/approvals" className="lnk">
                All approvals
              </a>
            }
          >
            {waiting.length === 0 ? (
              <Panel>
                <EmptyState title="All caught up">
                  Nothing is waiting for your decision. New drafts appear here the moment the crew finishes
                  them.
                </EmptyState>
              </Panel>
            ) : (
              <div className="panel">
                {waiting.map((e) =>
                  'chases' in e ? (
                    <ChaseGroupRow key="chases" chases={e.chases} now={now} canSendAll={canSendAll} />
                  ) : (
                    <DecisionRow key={e.approval.id} approval={e.approval} now={now} />
                  ),
                )}
                {more.length > 0 ? (
                  <a href="/app/approvals" className="panel-more">
                    {count(more.length)} more ·{' '}
                    {more
                      .slice(0, MORE_NAMED)
                      .map((e) => ('chases' in e ? `${e.chases.length} chases` : e.approval.title))
                      .map((t) => t.charAt(0).toLowerCase() + t.slice(1))
                      .join(', ')}
                    {more.length > MORE_NAMED ? ', …' : null}
                  </a>
                ) : null}
              </div>
            )}
          </Section>

          <Section
            title="Shipments needing attention"
            count={attention.length}
            action={
              <a href="/app/shipments" className="lnk">
                All shipments
              </a>
            }
          >
            <div className="panel">
              <DataTable
                caption="Shipments needing attention"
                rows={attention}
                rowKey={(r) => r.id}
                empty={
                  <EmptyState title="Nothing needs attention">
                    Shipments with a missing document, a mismatch or a decision waiting appear here.
                  </EmptyState>
                }
                columns={[
                  {
                    key: 'ref',
                    header: 'Shipment',
                    strong: true,
                    render: (r) => (
                      <a href={`/app/shipments/${r.ref}`} className="num">
                        {r.ref}
                      </a>
                    ),
                  },
                  {
                    key: 'route',
                    header: 'Route',
                    render: (r) => (
                      <>
                        {routeLabel(r.originName, r.destinationName)}{' '}
                        <span className="c-muted">
                          · {modeLabel(r.mode, r.containers, r.packageType, 'short')}
                        </span>
                      </>
                    ),
                  },
                  {
                    key: 'date',
                    header: 'Key date',
                    render: (r) => (
                      <span className={r.keyDate.kind === 'location' ? undefined : 'num'}>
                        {r.keyDate.phrase}
                      </span>
                    ),
                  },
                  {
                    key: 'needs',
                    header: 'Needs',
                    render: (r) => <StatusDot tone={dotTone(r.state.tone)}>{r.state.needs}</StatusDot>,
                  },
                  {
                    key: 'who',
                    header: 'Handled by',
                    hideBelow: 1200,
                    render: (r) => CREW[r.state.handledBy].title,
                  },
                ]}
              />
            </div>
          </Section>
        </div>

        <div className="home-side">
          <Section
            title={PERIOD[period].title}
            action={
              <Segmented
                label="Period"
                value={period}
                options={[
                  { value: 'today', label: 'Today', href: '/app' },
                  { value: 'week', label: 'Week', href: '/app?period=week' },
                  { value: 'month', label: 'Month', href: '/app?period=month' },
                ]}
              />
            }
          >
            <div className="panel">
              <div className="today-block">
                <span className="meta">
                  {PERIOD[period].tasks(workdayStart)}
                  {/* What the task count means to an owner (02 §2.12's estimate); nothing under an hour. */}
                  {hours > 0 ? ` · ≈ ${count(hours)} staff ${hours === 1 ? 'hour' : 'hours'} saved` : ''}
                </span>
                <div className="stat-line">
                  <span className="stat-value num">{count(tasks)}</span>
                  {delta === null ? null : (
                    <span className={`num stat-delta ${delta >= 0 ? 'c-ok' : 'c-crit'}`}>
                      {`${delta >= 0 ? '+' : ''}${delta}% ${vs}`}
                    </span>
                  )}
                </div>
                <div className="today-bar">
                  <div>
                    <span>Drafts approved without edits</span>
                    <span className="num">{editsPercent === null ? '—' : `${editsPercent}%`}</span>
                  </div>
                  <Progress value={editsPercent ?? 0} label="Drafts approved without edits" />
                </div>
              </div>
              <div className="today-fig">
                <span>Quote requests</span>
                <span className="num">{count(quotes.requests)}</span>
                <span className="meta">
                  {median === null
                    ? 'No replies yet'
                    : `Median first reply ${formatDuration(median)} · ${count(quotes.answeredWithin30)} within 30 min`}
                </span>
              </div>
              <div className="today-fig">
                <span>Checked</span>
                <span className="num">{count(checkedTotal)}</span>
                <span className="meta">
                  {count(checked.documents)} documents · {count(checked.invoices)} invoices
                </span>
                {checked.mismatches > 0 || checked.moneyFlaggedMinor > 0 ? (
                  <div className="today-badges">
                    {checked.mismatches > 0 ? (
                      <Badge tone="warn">
                        <span className="num">
                          {count(checked.mismatches)} {checked.mismatches === 1 ? 'mismatch' : 'mismatches'}
                        </span>
                      </Badge>
                    ) : null}
                    {checked.moneyFlaggedMinor > 0 ? (
                      <a href="/app/invoices" className="badge b-warn num">
                        {money(checked.moneyFlaggedMinor, tenant.currency)} flagged
                      </a>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          </Section>

          <Section
            title="Crew activity"
            action={
              <a href="/app/crew" className="lnk">
                Crew
              </a>
            }
          >
            {activity.length === 0 ? (
              <p className="meta" style={{ margin: 0 }}>
                No crew activity yet today.
              </p>
            ) : (
              <ActivityList entries={activity} timeZone={tz} />
            )}
          </Section>
        </div>
      </div>
    </>
  );

  const mobileBody = (
    <>
      <div className="stack" style={{ gap: 4 }}>
        <span className="meta">{longDate(now, tz)}</span>
        <h1 className="h1">{`${greeting(now, tz)}, ${firstName}`}</h1>
        <p className="page-sub">
          <span className="num">{count(tasksToday)}</span> tasks handled since {workdayStart}. {decisionWords}
        </p>
      </div>
      {pendingCount > 0 ? (
        <Button variant="primary" href="/app/approvals" block>
          Review {count(pendingCount)} {pendingCount === 1 ? 'approval' : 'approvals'}
        </Button>
      ) : null}
      {notices}
      {nothingYet ? connectMailbox : null}
      <Section
        title="Waiting for you"
        action={
          pendingCount > 0 ? (
            <a href="/app/approvals" className="lnk">
              See all
            </a>
          ) : undefined
        }
      >
        {entries.length === 0 ? (
          <div className="group">
            <EmptyState title="All caught up">Nothing is waiting for your decision.</EmptyState>
          </div>
        ) : (
          <div className="group">
            {entries
              .slice(0, 3)
              .map((e) =>
                'chases' in e ? (
                  <ChaseGroupItem key="chases" chases={e.chases} now={now} />
                ) : (
                  <DecisionItem key={e.approval.id} approval={e.approval} now={now} />
                ),
              )}
          </div>
        )}
      </Section>
      <Section title="Today">
        <div className="group tiles-2">
          <div>
            <span className="meta">Quote requests</span>
            <span className="num tile-value">{count(quotes.requests)}</span>
            <span className="meta">
              {median === null ? 'No replies yet' : `${formatDuration(median)} median reply`}
            </span>
          </div>
          <div>
            <span className="meta">Checked</span>
            <span className="num tile-value">{count(checkedTotal)}</span>
            {checked.moneyFlaggedMinor > 0 ? (
              <a href="/app/invoices" className="num c-warn tile-note">
                {money(checked.moneyFlaggedMinor, tenant.currency)} flagged
              </a>
            ) : (
              <span className="meta">
                {count(checked.documents)} documents · {count(checked.invoices)} invoices
              </span>
            )}
          </div>
        </div>
      </Section>
    </>
  );

  return (
    <>
      <AutoRefresh seconds={15} />
      <AppScreen active="home" desktop={desktop} mobile={{ title: tenant.name, body: mobileBody }} />
    </>
  );
}
