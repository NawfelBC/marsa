import { formatDuration, greeting, type PeriodKind } from '@marsa/core/metrics';
import { waitedText } from '@marsa/core/home';
import { inboxRepo, metrics } from '@marsa/db';
import { crewOfJob } from '@marsa/jobs';
import { Button, EmptyState, Kbd, Notice, Panel, Segmented } from '@marsa/ui';
import { Inbox, LayoutGrid, Plug } from 'lucide-react';
import type { Metadata } from 'next';
import { ageLabel } from '@marsa/core/metrics';
import {
  approvalHref,
  ChaseGroupRow,
  chaseGroupText,
  decisionMeta,
  DecisionRow,
  groupChases,
} from './_components/decisions';
import { KeyShortcut } from './_components/key-shortcut';
import { HomeLive } from './_home/home-live';
import { AttentionCards } from './_home/attention';
import {
  CrewCards,
  CrewMeta,
  JustFinished,
  MoneyCaption,
  MoneyChips,
  MoneyFigure,
  MoneyMonth,
  TasksToday,
} from './_home/home-ui';
import { loadHome } from './_home/load';
import { shellData } from './_shell/data';
import { AppScreen } from './_shell/screen';

export const metadata: Metadata = { title: 'Home' };

// Home, the control room (FEATURES-WOW §7, design/screens/Main, PhoneHome): how many decisions wait, today at
// a glance (shipments on track, the ones that need you, money protected), then the crew right now.
// Everything is read from the data on the server; the live stream applies what happens next, paced.

const PERIOD_WORD: Record<PeriodKind, string> = { today: 'today', week: 'this week', month: 'this month' };

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const period: PeriodKind = params.period === 'week' || params.period === 'month' ? params.period : 'today';
  const shell = await shellData();
  const { user, scope, tenant, pending, now } = shell;
  const tz = tenant.timezone;
  const [home, troubled, unsure] = await Promise.all([
    loadHome(shell, period),
    metrics.crewNeedingAttention(scope, now, crewOfJob),
    inboxRepo.needsReviewCount(scope),
  ]);
  const { decisions, track, needYou, attention, money, stats, cards } = home;
  const firstName = user.name.split(' ')[0];
  const dayWords = new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: tz,
  })
    .format(now)
    .replace(/^(\w+) /, '$1, ');
  const working = cards.some((c) => c.task?.status === 'working');
  const nothingYet = track.active === 0 && pending.length === 0 && home.tasksToday === 0;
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

  const decisionBar = (
    <section
      className={decisions.total > 0 ? 'hm-dbar fade-up' : 'hm-dbar calm'}
      aria-label="Decisions waiting"
    >
      <span className="hm-dn">{decisions.total}</span>
      <div className="hm-dt1">
        <b>{decisions.total === 1 ? 'decision waiting for you' : 'decisions waiting for you'}</b>
        <span>
          {decisions.oldestMinutes !== null
            ? `oldest waiting ${waitedText(decisions.oldestMinutes)}`
            : 'Nothing needs you right now'}
        </span>
      </div>
      {decisions.groups.length > 0 ? (
        <div className="hm-dsplit">
          <div className="hm-dseg" aria-hidden="true">
            {decisions.groups.map((g) => (
              <i key={g.group} className={`hm-k-${g.group}`} style={{ flex: g.count }} />
            ))}
          </div>
          <div className="hm-dleg">
            {decisions.groups.map((g) => (
              <span key={g.group}>
                <i className={`hm-k-${g.group}`} />
                {g.label}
              </span>
            ))}
          </div>
        </div>
      ) : null}
      {decisions.total > 0 ? (
        <Button variant="primary" href="/app/approvals">
          Start reviewing
          <Kbd>R</Kbd>
        </Button>
      ) : null}
    </section>
  );

  // The three headline numbers; the owner sees money protected first (§7 role-based order).
  const numbers = (phone: boolean) => {
    const onTrackNumber = (
      <div key="track" className="hm-gn">
        {phone ? null : <span className="hm-gl">Shipments on track</span>}
        <b>
          {track.onTrack.toLocaleString('en-US')}
          {phone ? null : <small>of {track.active.toLocaleString('en-US')}</small>}
        </b>
        <span className="hm-gs">
          {phone
            ? `of ${track.active.toLocaleString('en-US')} on track`
            : `${track.arriving.toLocaleString('en-US')} arriving this week`}
        </span>
      </div>
    );
    const needNumber = (
      <a key="need" href="/app/shipments?attention=1" className="hm-gn need">
        {phone ? null : <span className="hm-gl">Need you today</span>}
        <b>
          {needYou.total.toLocaleString('en-US')}
          {phone ? null : <small>{needYou.total === 1 ? 'shipment' : 'shipments'}</small>}
        </b>
        <span className="hm-gs">{phone ? 'need you' : needYou.text}</span>
      </a>
    );
    const moneyNumber = (
      <a key="money" href="/app/results" className="hm-gn money">
        {phone ? null : <span className="hm-gl">Money protected today</span>}
        <b>
          <MoneyFigure currency={home.currency} />
        </b>
        <span className="hm-gs">{phone ? 'protected today' : <MoneyMonth currency={home.currency} />}</span>
      </a>
    );
    return home.ownerLayout
      ? [moneyNumber, onTrackNumber, needNumber]
      : [onTrackNumber, needNumber, moneyNumber];
  };

  const glance = (
    <section className="hm-glance fade-up" aria-label="Today at a glance">
      <div className="hm-thead">
        <span className="hm-tlbl">Today at a glance</span>
        <a href="/app/map" className="lnk">
          Open map
        </a>
      </div>
      <div className="hm-gnums">{numbers(false)}</div>
      <div className="hm-gfoot">
        <MoneyChips currency={home.currency} />
        <MoneyCaption currency={home.currency} />
      </div>
      {attention.length > 0 ? (
        <>
          <div className="hm-bhead">
            <span>Shipments that need you</span>
            <a href="/app/shipments?attention=1" className="lnk">
              All {needYou.total} →
            </a>
          </div>
          <AttentionCards cards={attention} />
        </>
      ) : null}
    </section>
  );

  const periodWord = PERIOD_WORD[period];
  const mini = (
    <div className="hm-mini fade-up" aria-label={`Figures ${periodWord}`} role="group">
      <div>
        <b>{stats.answered.toLocaleString('en-US')}</b>
        <span>quote requests answered {periodWord}</span>
      </div>
      <div>
        <b>{stats.medianReplySeconds !== null ? formatDuration(stats.medianReplySeconds) : '—'}</b>
        <span>median first reply to quotes</span>
      </div>
      <div>
        <b>{stats.approvedWithoutEditsPercent !== null ? `${stats.approvedWithoutEditsPercent}%` : '—'}</b>
        <span>drafts approved without edits</span>
      </div>
      <div>
        <b>{stats.documentsChecked.toLocaleString('en-US')}</b>
        <span>documents checked</span>
      </div>
    </div>
  );

  // Two or more chases read as one entry (B108), so four entries can stand for more approvals.
  const entries = groupChases(pending);
  const waiting = entries.slice(0, 4);
  const shown = waiting.reduce((n, e) => n + ('chases' in e ? e.chases.length : 1), 0);
  const more = pending.length - shown;
  const rest = entries
    .slice(4, 6)
    .map((e) => ('chases' in e ? `${e.chases.length} chases` : e.approval.title));
  const withLive = (children: React.ReactNode) => (
    <HomeLive
      afterEventId={home.afterEventId}
      money={{
        today: money.today,
        month: money.month,
        byKind: money.byKind,
        caption: money.items[0]
          ? {
              key: 'first',
              amountMinor: money.items[0].amountMinor,
              text: money.items[0].caption,
              href: money.items[0].href,
            }
          : null,
      }}
      tasks={cards.map((c) => [c.roleKey, c.task])}
      finished={home.finished.map((f) => ({
        key: f.taskId,
        at: f.finishedAt.toISOString(),
        roleKey: f.roleKey,
        title: f.title,
        summary: f.summary,
        href: f.href,
        fresh: false,
      }))}
      tasksToday={home.tasksToday}
    >
      {children}
    </HomeLive>
  );

  const desktop = (
    <>
      {pending.length > 0 ? <KeyShortcut letter="r" href="/app/approvals" /> : null}
      <section className="hm-hero" aria-label="Today">
        <div className="hm-top">
          <div className="hm-top-l">
            <a href="/app/live" className={working ? 'hm-livetag' : 'hm-livetag quiet'}>
              <span className={working ? 'live-pulse c-ok' : 'live-pulse c-muted'} aria-hidden="true" />
              {working ? 'LIVE · crew on shift' : 'Crew quiet right now'}
            </a>
            <h1 className="meta" style={{ margin: 0, fontWeight: 400 }}>
              {dayWords} · {greeting(now, tz)}, {firstName}
            </h1>
          </div>
          <Segmented
            label="Period"
            options={[
              { value: 'today', label: 'Today', href: '/app' },
              { value: 'week', label: 'Week', href: '/app?period=week' },
              { value: 'month', label: 'Month', href: '/app?period=month' },
            ]}
            value={period}
          />
        </div>
        {notices}
        {nothingYet ? connectMailbox : null}
        {decisionBar}
        {glance}
        {mini}
      </section>
      <section className="hm-sec" aria-label="Your crew right now">
        <div className="hm-sec-head">
          <div>
            <h2 className="h2">Your crew right now</h2>
            <CrewMeta cards={cards} />
          </div>
          <a href="/app/live" className="lnk">
            Watch live
          </a>
        </div>
        <CrewCards cards={cards} tz={tz} />
      </section>
      <div className="hm-lower">
        <section aria-label="Waiting for you">
          <div className="hm-sec-head">
            <div>
              <h2 className="h2">Waiting for you</h2>
              <span className="meta num">{pending.length}</span>
            </div>
            <a href="/app/approvals" className="lnk">
              All approvals
            </a>
          </div>
          {waiting.length === 0 ? (
            <Panel>
              <EmptyState title="Nothing waiting for you">Drafts the crew prepares appear here.</EmptyState>
            </Panel>
          ) : (
            <div className="panel">
              {waiting.map((e) =>
                'chases' in e ? (
                  <ChaseGroupRow
                    key="chases"
                    chases={e.chases}
                    now={now}
                    canSendAll={home.canSendAllChases}
                  />
                ) : (
                  <DecisionRow key={e.approval.id} approval={e.approval} now={now} />
                ),
              )}
              {more > 0 ? (
                <a href="/app/approvals" className="hm-more meta">
                  {more} more · {rest.join(', ')}
                </a>
              ) : null}
            </div>
          )}
        </section>
        <section aria-label="Just finished">
          <div className="hm-sec-head">
            <h2 className="h2">Just finished</h2>
            <TasksToday />
          </div>
          <JustFinished tz={tz} />
          <h2 className="h2" style={{ marginTop: 8 }}>
            Coming up
          </h2>
          {home.coming.length === 0 ? (
            <p className="meta" style={{ margin: 0 }}>
              No arrivals, sailings or free-time deadlines in the next week.
            </p>
          ) : (
            <div className="panel">
              {home.coming.map((c) => (
                <a key={c.key} href={c.href} className="hm-qrow">
                  <span className={`st c-${c.tone}`}>
                    <i />
                  </span>
                  {'container' in c && c.container ? (
                    // The design's "MSKU4821930 free time ends": the container set in mono.
                    <span>
                      <span className="mono">{c.container}</span>{' '}
                      <span className={`hm-${c.tone}-text`}>free time ends</span>
                    </span>
                  ) : (
                    <span className={c.key.startsWith('ft-') ? `hm-${c.tone}-text` : undefined}>
                      {c.text}
                    </span>
                  )}
                  <span className={c.key.startsWith('ft-') ? `meta hm-${c.tone}-text` : 'meta'}>
                    {c.when}
                  </span>
                </a>
              ))}
            </div>
          )}
        </section>
      </div>
    </>
  );

  const mobileBody = (
    <>
      <div className="cluster" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
        <h1 style={{ margin: 0, fontSize: 21, fontWeight: 600, letterSpacing: '-0.02em' }}>
          {greeting(now, tz)}, {firstName}
        </h1>
        <span className="meta">
          {new Intl.DateTimeFormat('en-GB', {
            weekday: 'short',
            day: 'numeric',
            month: 'short',
            timeZone: tz,
          })
            .format(now)
            .replace(',', '')}
        </span>
      </div>
      {notices}
      {nothingYet ? connectMailbox : null}
      {pending.length > 0 ? (
        <a href="/app/approvals" className="hm-review">
          Review {pending.length} {pending.length === 1 ? 'decision' : 'decisions'}
        </a>
      ) : null}
      <section className="hm-pcard" aria-label="Today at a glance">
        <div className="hm-thead">
          <span className="hm-tlbl">Today at a glance</span>
          <a href="/app/map">Map</a>
        </div>
        <div className={home.ownerLayout ? 'hm-g3 owner' : 'hm-g3'}>{numbers(true)}</div>
        <MoneyCaption currency={home.currency} phone />
      </section>
      {attention.length > 0 ? (
        <section className="stack" style={{ gap: 8 }} aria-label="Need you today">
          <div className="cluster" style={{ justifyContent: 'space-between' }}>
            <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>Need you today</h2>
            <a href="/app/shipments?attention=1" className="lnk">
              All {needYou.total}
            </a>
          </div>
          <AttentionCards cards={attention} phone />
        </section>
      ) : null}
      <section className="stack" style={{ gap: 8 }} aria-label="Your crew right now">
        <div className="cluster" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>Your crew right now</h2>
          <a href="/app/live" className="lnk">
            Watch live
          </a>
        </div>
        <CrewCards cards={cards} tz={tz} phone limit={4} />
      </section>
      <section className="stack" style={{ gap: 8 }} aria-label="Waiting for you">
        <div className="cluster" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>Waiting for you</h2>
          <a href="/app/approvals" className="lnk">
            All
          </a>
        </div>
        {pending.length === 0 ? (
          <p className="meta" style={{ margin: 0 }}>
            Nothing waiting for you.
          </p>
        ) : (
          <div className="group">
            {entries.slice(0, 3).map((e) => {
              if ('chases' in e) {
                const g = chaseGroupText(e.chases);
                return (
                  <a key="chases" href="/app/approvals" className="hm-pitem">
                    <span className="tx">
                      <span className="nm">{g.title}</span>
                      <span className="meta">{g.meta}</span>
                    </span>
                    <span className="meta num">{ageLabel(g.newest.createdAt, now)}</span>
                  </a>
                );
              }
              const a = e.approval;
              return (
                <a key={a.id} href={approvalHref(a)} className="hm-pitem">
                  <span className="tx">
                    <span className="nm">{a.title}</span>
                    <span className="meta">{decisionMeta(a)}</span>
                  </span>
                  <span className="meta num">{ageLabel(a.createdAt, now)}</span>
                </a>
              );
            })}
          </div>
        )}
      </section>
    </>
  );

  // One live stream for the page: the desktop and phone layouts share it.
  return withLive(
    <AppScreen
      active="home"
      mainClassName="home"
      desktop={desktop}
      mobile={{ title: tenant.name, body: mobileBody, bodyClassName: 'hm-pbody' }}
    />,
  );
}
