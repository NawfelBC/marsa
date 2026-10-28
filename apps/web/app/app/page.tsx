import { formatMoney } from '@marsa/core/format';
import {
  countWord,
  crewStatus,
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
import { CREW } from '@marsa/core/crew';
import { modeLabel, routeLabel } from '@marsa/core/shipments';
import { crewOfJob } from '@marsa/jobs';
import { inboxRepo, metrics, shipmentViewsRepo, tenantsRepo } from '@marsa/db';
import {
  Button,
  Card,
  CardHeader,
  Cell,
  Chip,
  DataTable,
  EmptyState,
  GroupedList,
  MobileCard,
  MobileHello,
  MobileIconButton,
  MobileList,
  MobileSection,
  MobileStat,
  PageHead,
  Progress,
  Segmented,
  StatGrid,
} from '@marsa/ui/legacy';
import { Bell, Search } from 'lucide-react';
import type { Metadata } from 'next';
import { clock } from '@/lib/server';
import { AutoRefresh } from '../_components/auto-refresh';
import {
  ActivityTimeline,
  ApprovalItem,
  ApprovalRow,
  ChaseGroupItem,
  ChaseGroupRow,
  groupChases,
} from './_components/approvals';
import { shellData } from './_shell/data';
import { AppScreen } from './_shell/screen';

export const metadata: Metadata = { title: 'Mission Control' };

const PERIOD_WORDS: Record<PeriodKind, { title: string; since: (start: string) => string; vs: string }> = {
  today: { title: 'Crew output today', since: (start) => `since ${start}, all departments`, vs: '' },
  week: {
    title: 'Crew output this week',
    since: () => 'this week so far, all departments',
    vs: 'vs last week',
  },
  month: {
    title: 'Crew output this month',
    since: () => 'this month so far, all departments',
    vs: 'vs last month',
  },
};

function money(minor: number, currency: string) {
  return formatMoney(minor, currency, { decimals: 'auto' });
}

export default async function MissionControlPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const period: PeriodKind = params.period === 'week' || params.period === 'month' ? params.period : 'today';
  const { user, scope, tenant, rules, pending, unread, now } = await shellData();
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
    crew,
    edits,
    quotes,
    checked,
    activity,
    attention,
    troubled,
    unsure,
    hours,
    hoursToday,
    controllerMode,
  ] = await Promise.all([
    metrics.tasksHandled(scope, outputPeriod),
    metrics.tasksHandled(scope, previousPeriod(period, elapsed, tz)),
    metrics.tasksHandled(scope, todayFromWorkday),
    metrics.crewWorking(scope, day),
    metrics.approvedWithoutEdits(scope, period === 'today' ? day : outputPeriod),
    metrics.quoteRequestStats(scope, day),
    metrics.checkedStats(scope, day),
    metrics.latestCrewActivity(scope, 6, now),
    shipmentViewsRepo.needingAttention(scope, { now, timeZone: tz }),
    metrics.crewNeedingAttention(scope, now, crewOfJob),
    inboxRepo.needsReviewCount(scope),
    metrics.hoursSaved(scope, outputPeriod, rules.timeSaved.minutesPerTask),
    metrics.hoursSaved(scope, todayFromWorkday, rules.timeSaved.minutesPerTask),
    tenantsRepo.crewMode(scope, 'shipment_controller'),
  ]);

  const firstName = user.name.split(' ')[0];
  const pendingCount = pending.length;
  const entries = groupChases(pending);
  const waiting = entries.slice(0, 5);
  // The grouped chases send in one go only where the queue's bulk approval would take them (02 §2.5.3);
  // an operator acting as a user confirms each decision on its own screen (07 §4.8).
  const canSendAll =
    rules.approvals.bulkApproveKinds.includes('send_chase') && controllerMode === 'normal' && !user.operator;
  const delta = deltaPercent(tasks, tasksBefore);
  const vs = period === 'today' ? `vs last ${weekdayName(now, tz)}` : PERIOD_WORDS[period].vs;
  const deltaText = delta === null ? null : `${delta >= 0 ? '+' : ''}${delta}% ${vs}`;
  const subtitle =
    `Your crew handled ${tasksToday.toLocaleString('en-US')} tasks since ${workdayStart}. ` +
    (pendingCount > 0
      ? `${countWord(pendingCount, { capitalize: true })} need your decision.`
      : 'Nothing needs your decision.');
  const crewChip = crewStatus(crew, now, tz, workdayStart);
  // What the task count means to an owner (02 §2.12's estimate); nothing under an hour.
  const hoursText =
    hours > 0 ? `≈ ${hours.toLocaleString('en-US')} staff ${hours === 1 ? 'hour' : 'hours'} saved` : null;
  // A hired crew member with a failed job in the last 30 minutes (02 §2.4).
  const attentionChip =
    troubled.length > 0 ? (
      <a href="/app/crew" style={{ textDecoration: 'none' }}>
        <Chip tone="warn" dot style={{ padding: '8px 14px' }}>
          {troubled.length === 1
            ? '1 crew member needs attention'
            : `${troubled.length} crew members need attention`}
        </Chip>
      </a>
    ) : null;
  // Emails the Operations Coordinator could not place (06 §8.3): a person sorts them.
  const unsureChip =
    unsure > 0 ? (
      <a href="/app/inbox" style={{ textDecoration: 'none' }}>
        <Chip tone="warn" dot style={{ padding: '8px 14px' }}>
          {`Operations Coordinator is unsure about ${unsure === 1 ? '1 email' : `${unsure} emails`}`}
        </Chip>
      </a>
    ) : null;
  const checkedTotal = checked.documents + checked.invoices;
  const editsPercent = edits.percent;
  const quoteBar = quotes.requests > 0 ? Math.round((quotes.answeredWithin30 / quotes.requests) * 100) : 0;
  const nothingYet =
    tasksToday === 0 && attention.length === 0 && pendingCount === 0 && activity.length === 0 && unsure === 0;

  const periodSwitch = (fullWidth = false) => (
    <Segmented
      label="Period"
      value={period}
      fullWidth={fullWidth}
      options={[
        { value: 'today', label: 'Today', href: '/app' },
        { value: 'week', label: 'Week', href: '/app?period=week' },
        { value: 'month', label: 'Month', href: '/app?period=month' },
      ]}
    />
  );

  const reviewButton =
    pendingCount > 0 ? (
      <Button href="/app/approvals" variant="primary" size="lg">
        Review {pendingCount} approvals
      </Button>
    ) : (
      <Chip tone="muted">Nothing waiting</Chip>
    );

  const desktop = (
    <>
      <PageHead
        eyebrow={`${longDate(now, tz)} · ${tenant.name}`}
        title={`${greeting(now, tz)}, ${firstName}`}
        sub={subtitle}
        actions={
          <>
            {crewChip ? (
              <Chip tone={crewChip.tone} dot style={{ padding: '8px 14px' }}>
                {crewChip.text}
              </Chip>
            ) : null}
            {attentionChip}
            {unsureChip}
            {reviewButton}
          </>
        }
      />
      {nothingYet ? (
        <Card>
          <EmptyState
            title="Your crew starts working as soon as your mailbox is connected"
            action={<Button href="/app/settings/connections">Connect a mailbox</Button>}
          >
            Emails, documents and quote requests will appear here, with what needs your decision.
          </EmptyState>
        </Card>
      ) : null}
      <section aria-label="Today at a glance" className="mc-glance">
        <Card glow className="m-span-2" style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <CardHeader
            title={PERIOD_WORDS[period].title}
            titleAs="h3"
            subtitle={PERIOD_WORDS[period].since(workdayStart)}
            action={periodSwitch()}
          />
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
            <span
              className="m-num"
              style={{ fontSize: 60, fontWeight: 600, letterSpacing: '-0.035em', lineHeight: 1 }}
            >
              {tasks.toLocaleString('en-US')}
            </span>
            <span style={{ fontSize: 15, color: 'var(--text-2)' }}>tasks handled</span>
            {deltaText ? (
              <span className={delta! >= 0 ? 'm-delta-up' : 'm-delta-down'}>{deltaText}</span>
            ) : null}
          </div>
          {hoursText ? (
            <span style={{ fontSize: 20, fontWeight: 700, marginTop: -8 }}>{hoursText}</span>
          ) : null}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: 13,
                color: 'var(--muted)',
              }}
            >
              <span>Drafts approved without edits</span>
              <span className="m-num" style={{ color: 'var(--text)', fontWeight: 800 }}>
                {editsPercent === null ? '—' : `${editsPercent}%`}
              </span>
            </div>
            <Progress value={editsPercent ?? 0} label="Drafts approved without edits" />
          </div>
        </Card>
        <Card className="m-stat">
          <span className="m-stat-label">Quote requests</span>
          <span className="m-stat-value">{quotes.requests.toLocaleString('en-US')}</span>
          <span style={{ fontSize: 13, color: 'var(--text-2)' }}>
            Typical reply time{' '}
            <strong style={{ color: 'var(--text)' }}>
              {quotes.medianFirstReplySeconds === null ? '—' : formatDuration(quotes.medianFirstReplySeconds)}
            </strong>
          </span>
          <div style={{ marginTop: 6 }}>
            <Progress thin value={quoteBar} label="Quote requests answered within 30 minutes" />
          </div>
          <span style={{ fontSize: 12, color: 'var(--faint)' }}>
            {quotes.answeredWithin30} of {quotes.requests} answered within 30 min
          </span>
        </Card>
        <Card className="m-stat">
          <span className="m-stat-label">Checked today</span>
          <span className="m-stat-value">{checkedTotal.toLocaleString('en-US')}</span>
          <span style={{ fontSize: 13, color: 'var(--text-2)' }}>
            {checked.documents.toLocaleString('en-US')} documents · {checked.invoices.toLocaleString('en-US')}{' '}
            invoices
          </span>
          {checked.moneyFlaggedMinor > 0 ? (
            // The money the owner would otherwise have paid: the line that matters most on this card.
            <a href="/app/invoices" style={{ textDecoration: 'none', marginTop: 6 }}>
              <span
                className="m-num"
                style={{
                  display: 'block',
                  fontSize: 24,
                  fontWeight: 700,
                  color: 'var(--warn)',
                  lineHeight: 1.1,
                }}
              >
                {money(checked.moneyFlaggedMinor, tenant.currency)} flagged
              </span>
              <span style={{ fontSize: 12, color: 'var(--faint)' }}>on supplier invoices, before paying</span>
            </a>
          ) : null}
          {checked.mismatches > 0 ? (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
              <Chip tone="warn">
                {checked.mismatches} {checked.mismatches === 1 ? 'mismatch' : 'mismatches'}
              </Chip>
            </div>
          ) : null}
        </Card>
      </section>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
        <Card
          as="section"
          aria-label="Waiting for your decision"
          style={{ flex: '2 1 620px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }}
        >
          <CardHeader
            title="Waiting for your decision"
            style={{ paddingBottom: 6 }}
            action={
              <a href="/app/approvals" style={{ fontSize: 13, fontWeight: 700 }}>
                Open approvals
              </a>
            }
          />
          {waiting.length === 0 ? (
            <EmptyState>Nothing is waiting for your decision.</EmptyState>
          ) : (
            waiting.map((e) =>
              'chases' in e ? (
                <ChaseGroupRow key="chases" chases={e.chases} now={now} canSendAll={canSendAll} />
              ) : (
                <ApprovalRow
                  key={e.approval.id}
                  approval={e.approval}
                  now={now}
                  actingAs={user.operator !== null}
                />
              ),
            )
          )}
        </Card>
        <Card
          as="section"
          aria-label="Crew activity"
          style={{ flex: '1 1 320px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}
        >
          <CardHeader
            title="Live crew activity"
            action={
              <a href="/app/crew" style={{ fontSize: 13, fontWeight: 700 }}>
                Your crew
              </a>
            }
          />
          {activity.length === 0 ? (
            <EmptyState>No crew activity yet today.</EmptyState>
          ) : (
            <ActivityTimeline entries={activity} timeZone={tz} />
          )}
        </Card>
      </div>
      <Card as="section" aria-label="Shipments needing attention">
        <CardHeader
          title="Shipments needing attention"
          style={{ paddingBottom: 8 }}
          action={
            <a href="/app/shipments" style={{ fontSize: 13, fontWeight: 700 }}>
              All shipments
            </a>
          }
        />
        <DataTable
          caption="Shipments needing attention"
          rows={attention}
          rowKey={(r) => r.id}
          empty={<EmptyState>No shipment needs attention right now.</EmptyState>}
          columns={[
            {
              key: 'ref',
              header: 'Shipment',
              render: (r) => (
                <a href={`/app/shipments/${r.ref}`} style={{ color: 'var(--text)' }}>
                  {r.ref}
                </a>
              ),
            },
            {
              key: 'mode',
              header: 'Mode',
              hideBelow: 1200,
              render: (r) => modeLabel(r.mode, r.containers, r.packageType),
            },
            { key: 'route', header: 'Route', render: (r) => routeLabel(r.originName, r.destinationName) },
            {
              key: 'date',
              header: 'Key date',
              render: (r) => (
                <span className={r.keyDate.kind === 'location' ? undefined : 'm-num'}>
                  {r.keyDate.phrase}
                </span>
              ),
            },
            {
              key: 'needs',
              header: 'Needs',
              render: (r) => (
                <Chip tone={r.state.tone} dot>
                  {r.state.needs}
                </Chip>
              ),
            },
            {
              key: 'who',
              header: 'Handled by',
              hideBelow: 1200,
              render: (r) => CREW[r.state.handledBy].title,
            },
          ]}
        />
      </Card>
    </>
  );

  const watch = attention.filter((r) => r.state.urgency !== 3).slice(0, 3);
  const mobileBody = (
    <>
      <MobileHello eyebrow={longDate(now, tz)} title={`${greeting(now, tz)}, ${firstName}`} sub={subtitle} />
      {pendingCount > 0 ? (
        <Button href="/app/approvals" variant="primary" size="lg" block>
          Review {pendingCount} approvals
        </Button>
      ) : null}
      {nothingYet ? (
        <MobileCard>
          <EmptyState
            title="Your crew starts working as soon as your mailbox is connected"
            action={<Button href="/app/settings/connections">Connect a mailbox</Button>}
          >
            Emails, documents and quote requests will appear here.
          </EmptyState>
        </MobileCard>
      ) : null}
      <MobileCard
        glow
        aria-label="Crew output today"
        style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
      >
        <div className="mm-sechead">
          <span className="m-h3">{PERIOD_WORDS.today.title}</span>
          {crewChip ? (
            <Chip tone={crewChip.tone} dot>
              {crewChip.short}
            </Chip>
          ) : null}
          {troubled.length > 0 ? (
            <a href="/app/crew" style={{ textDecoration: 'none' }}>
              <Chip tone="warn" dot>
                {troubled.length} need attention
              </Chip>
            </a>
          ) : null}
          {unsure > 0 ? (
            <a href="/app/inbox" style={{ textDecoration: 'none' }}>
              <Chip tone="warn" dot>
                {unsure === 1 ? '1 email to sort' : `${unsure} emails to sort`}
              </Chip>
            </a>
          ) : null}
        </div>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
          <span
            className="m-num"
            style={{ fontSize: 50, fontWeight: 600, letterSpacing: '-0.035em', lineHeight: 1 }}
          >
            {tasksToday.toLocaleString('en-US')}
          </span>
          <span style={{ fontSize: 14, color: 'var(--text-2)' }}>tasks</span>
          {period === 'today' && deltaText ? (
            <span className={delta! >= 0 ? 'm-delta-up' : 'm-delta-down'}>
              {`${delta! >= 0 ? '+' : ''}${delta}% vs last ${weekdayName(now, tz).slice(0, 3)}`}
            </span>
          ) : null}
        </div>
        {hoursToday > 0 ? (
          <span style={{ fontSize: 17, fontWeight: 700, marginTop: -6 }}>
            {`≈ ${hoursToday.toLocaleString('en-US')} staff ${hoursToday === 1 ? 'hour' : 'hours'} saved`}
          </span>
        ) : null}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: 12.5,
              color: 'var(--muted)',
            }}
          >
            <span>Drafts approved without edits</span>
            <span className="m-num" style={{ color: 'var(--text)', fontWeight: 800 }}>
              {editsPercent === null ? '—' : `${editsPercent}%`}
            </span>
          </div>
          <Progress value={editsPercent ?? 0} height={10} label="Drafts approved without edits" />
        </div>
      </MobileCard>
      <StatGrid>
        <MobileStat
          label="Quote requests"
          value={quotes.requests}
          note={
            quotes.medianFirstReplySeconds === null
              ? 'no replies yet'
              : `typical reply ${formatDuration(quotes.medianFirstReplySeconds)}`
          }
        />
        <MobileStat
          label="Checked today"
          value={checkedTotal.toLocaleString('en-US')}
          note={`${checked.documents} documents · ${checked.invoices} invoices`}
        />
      </StatGrid>
      {checked.moneyFlaggedMinor > 0 ? (
        <a href="/app/invoices" style={{ textDecoration: 'none' }}>
          <MobileCard style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span
              className="m-num"
              style={{ fontSize: 24, fontWeight: 700, color: 'var(--warn)', lineHeight: 1.1 }}
            >
              {money(checked.moneyFlaggedMinor, tenant.currency)} flagged
            </span>
            <span style={{ fontSize: 12.5, color: 'var(--faint)' }}>on supplier invoices, before paying</span>
          </MobileCard>
        </a>
      ) : null}
      <MobileSection
        title="Waiting for you"
        link={pendingCount > 0 ? { href: '/app/approvals', label: `See all ${pendingCount}` } : undefined}
      >
        {pending.length === 0 ? (
          <MobileCard>
            <EmptyState>Nothing is waiting for your decision.</EmptyState>
          </MobileCard>
        ) : (
          <MobileList>
            {entries
              .slice(0, 4)
              .map((e, i) =>
                'chases' in e ? (
                  <ChaseGroupItem
                    key="chases"
                    chases={e.chases}
                    now={now}
                    first={i === 0}
                    canSendAll={canSendAll}
                  />
                ) : (
                  <ApprovalItem
                    key={e.approval.id}
                    approval={e.approval}
                    now={now}
                    first={i === 0}
                    actingAs={user.operator !== null}
                  />
                ),
              )}
          </MobileList>
        )}
      </MobileSection>
      <MobileSection title="Shipments to watch" link={{ href: '/app/shipments', label: 'All' }}>
        {watch.length === 0 ? (
          <MobileCard>
            <EmptyState>No shipment needs attention right now.</EmptyState>
          </MobileCard>
        ) : (
          <GroupedList>
            {watch.map((r) => (
              <Cell
                key={r.id}
                href={`/app/shipments/${r.ref}`}
                chevron={false}
                title={r.ref}
                desc={`${modeLabel(r.mode, r.containers, r.packageType, 'short')} · ${routeLabel(r.originName, r.destinationName)} · ${r.keyDate.phrase.charAt(0).toLowerCase()}${r.keyDate.phrase.slice(1)}`}
                value={
                  <Chip tone={r.state.tone} dot>
                    {r.state.short}
                  </Chip>
                }
              />
            ))}
          </GroupedList>
        )}
      </MobileSection>
      <MobileSection title="Live crew activity" link={{ href: '/app/crew', label: 'Crew' }}>
        <MobileCard>
          {activity.length === 0 ? (
            <EmptyState>No crew activity yet today.</EmptyState>
          ) : (
            <ActivityTimeline entries={activity.slice(0, 3)} timeZone={tz} />
          )}
        </MobileCard>
      </MobileSection>
    </>
  );

  return (
    <>
      <AutoRefresh seconds={15} />
      <AppScreen
        active="home"
        desktop={desktop}
        mobile={{
          title: 'Mission Control',
          subtitle: tenant.name,
          actions: (
            <>
              <MobileIconButton
                label="Search"
                href="/app/search"
                icon={<Search size={18} aria-hidden="true" />}
              />
              <MobileIconButton
                label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
                href="/app/notifications"
                pip={unread > 0}
                icon={<Bell size={18} aria-hidden="true" />}
              />
            </>
          ),
          body: mobileBody,
        }}
      />
    </>
  );
}
