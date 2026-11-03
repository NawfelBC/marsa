import { greeting } from '@marsa/core/metrics';
import { inboxRepo, metrics } from '@marsa/db';
import { crewOfJob } from '@marsa/jobs';
import { Button, EmptyState, Notice, Panel } from '@marsa/ui';
import { Inbox, LayoutGrid, Plug } from 'lucide-react';
import type { Metadata } from 'next';
import { ComingUp } from './_home/coming-up';
import { Doors } from './_home/doors';
import { HomeLive } from './_home/home-live';
import { CrewHead, JustFinished } from './_home/home-ui';
import { loadHome } from './_home/load';
import { shellData } from './_shell/data';
import { AppScreen } from './_shell/screen';

export const metadata: Metadata = { title: 'Home' };

// Home (FEATURES-WOW §7, design/screens/Main, PhoneHome): a calm overview, not a dashboard. Three doors
// (decisions waiting, shipments that need attention, money protected) that link out, then what is coming
// up and what the crew just finished. Everything is read from the data on the server; the live stream
// applies what happens next, paced.

export default async function HomePage() {
  const shell = await shellData();
  const { user, tenant, pending, now, scope } = shell;
  const tz = tenant.timezone;
  const [home, troubled, unsure] = await Promise.all([
    loadHome(shell),
    metrics.crewNeedingAttention(scope, now, crewOfJob),
    inboxRepo.needsReviewCount(scope),
  ]);
  const firstName = user.name.split(' ')[0];
  const date = new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: tz,
  })
    .format(now)
    .replace(/^(\w+) /, '$1, ');
  const nothingYet = home.active === 0 && pending.length === 0 && home.tasksToday === 0;

  // Only when something is wrong or missing; a calm day shows none of these.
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
      {nothingYet ? (
        <Panel>
          <EmptyState
            icon={<Plug size={18} strokeWidth={1.8} aria-hidden />}
            title="Get set up"
            action={
              <>
                <Button variant="primary" size="sm" href="/app/settings/setup">
                  Get set up
                </Button>
                <Button size="sm" href="/app/settings/connections">
                  Connect a mailbox
                </Button>
              </>
            }
          >
            Your crew starts working as soon as your mailbox is connected. Setup shows the few steps left;
            then emails, documents and quote requests appear here, with what needs your decision.
          </EmptyState>
        </Panel>
      ) : null}
    </>
  );

  const greetingBlock = (
    <div className="hm-hd hm-rise hm-r1">
      <span className="hm-date">{date}</span>
      <h1>
        {greeting(now, tz)}, {firstName}
      </h1>
      <p>Three things matter today. Everything else is handled.</p>
    </div>
  );

  const comingHead = (phone: boolean) => (
    <div className="hm-sec-h">
      <h2>Coming up</h2>
      <a href="/app/shipments" className="lnk">
        {phone ? 'Shipments' : 'Shipments →'}
      </a>
    </div>
  );
  const finishedHead = (phone: boolean) => (
    <div className="hm-sec-h">
      <h2>Just finished</h2>
      <CrewHead tz={tz} now={now.toISOString()} lastTaskAt={home.lastTaskAt} phone={phone} />
    </div>
  );

  const desktop = (
    <>
      {greetingBlock}
      {notices}
      <Doors home={home} phone={false} />
      <div className="hm-below hm-rise hm-r5">
        <section className="hm-panel" aria-label="Coming up">
          {comingHead(false)}
          <ComingUp items={home.coming} />
        </section>
        <section className="hm-panel" aria-label="Just finished">
          {finishedHead(false)}
          <JustFinished tz={tz} limit={4} />
        </section>
      </div>
    </>
  );

  const mobileBody = (
    <>
      {greetingBlock}
      {notices}
      <Doors home={home} phone />
      <section className="hm-sec hm-rise hm-r5" aria-label="Coming up">
        {comingHead(true)}
        <div className="hm-panel">
          <ComingUp items={home.coming.slice(0, 3)} />
        </div>
      </section>
      <section className="hm-sec hm-rise hm-r6" aria-label="Just finished">
        {finishedHead(true)}
        <div className="hm-panel">
          <JustFinished tz={tz} limit={3} />
        </div>
      </section>
    </>
  );

  // One live stream for the page: the desktop and phone layouts share it.
  return (
    <HomeLive
      afterEventId={home.afterEventId}
      money={home.money}
      counted={home.counted}
      currency={home.currency}
      finished={home.finished.map((f) => ({ ...f, fresh: false }))}
      tasksToday={home.tasksToday}
      now={home.now}
      lastTaskAt={home.lastTaskAt}
    >
      <AppScreen
        active="home"
        mainClassName="home"
        desktop={desktop}
        mobile={{ title: tenant.name, body: mobileBody, bodyClassName: 'hm-pbody' }}
      />
    </HomeLive>
  );
}
