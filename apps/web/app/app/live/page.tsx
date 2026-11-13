import type { Metadata } from 'next';
import { Button, HeroBackdrop, LivePulse, Segmented } from '@marsa/ui';
import { LiveProvider } from '../_components/live';
import { shellData } from '../_shell/data';
import { AppScreen } from '../_shell/screen';
import { clock } from '@/lib/server';
import { IncomingBoard } from './incoming-board';
import { loadIncoming } from './incoming-load';
import { LiveBoard } from './live-board';
import { loadLive } from './load';

export const metadata: Metadata = { title: 'Live' };

// Crew at work, live (FEATURES-WOW §1). Server-rendered from the recorded traces, then the stream.

export default async function LivePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const period = params.period === 'week' ? 'week' : 'today';
  // B280: "Incoming" follows each email from the moment it is stored; "Crew" is each crew member's lane.
  const view = params.view === 'incoming' ? 'incoming' : 'crew';
  const { scope, tenant, rules, now, pending } = await shellData();
  const tz = tenant.timezone;
  const [data, incoming] = await Promise.all([
    loadLive(scope, { now, timeZone: tz, rules, period }),
    view === 'incoming'
      ? loadIncoming(scope, { realNow: clock.now(), businessNow: now, timeZone: tz })
      : Promise.resolve([]),
  ]);
  const viewSwitch = (
    <Segmented
      label="View"
      options={[
        { value: 'crew', label: 'Crew', href: period === 'week' ? '/app/live?period=week' : '/app/live' },
        { value: 'incoming', label: 'Incoming', href: '/app/live?view=incoming' },
      ]}
      value={view}
    />
  );
  const working = data.lanes.filter((l) => l.task?.status === 'working').length;
  const waiting = (
    <section className="panel" aria-label="Waiting for you">
      <div className="lv-wq-h">
        <div className="cluster" style={{ gap: 8, alignItems: 'baseline' }}>
          <h2 className="h2">Waiting for you</h2>
          <span className="meta num">{pending.length}</span>
        </div>
        {pending.length > 0 ? <LivePulse tone="accent" /> : null}
      </div>
      {pending.slice(0, 3).map((a) => (
        <a key={a.id} href={`/app/approvals/${a.id}`} className="lv-wq-row">
          <span className="lv-wq-t">{a.title}</span>
          <span className="meta">{a.summary}</span>
        </a>
      ))}
      {pending.length > 0 ? (
        <div className="lv-wq-foot">
          <Button variant="primary" href="/app/approvals">
            Start reviewing
          </Button>
        </div>
      ) : (
        <p className="meta" style={{ margin: 0, padding: '0 16px 14px' }}>
          Nothing waiting for you.
        </p>
      )}
    </section>
  );
  const header = (
    <header className="lv-hero hero-host">
      <HeroBackdrop />
      <div className="lv-hero-top">
        <div className="stack" style={{ gap: 6 }}>
          <div className="cluster" style={{ gap: 12 }}>
            <h1 className="h1">Your crew, live</h1>
            <span className={working > 0 ? 'hm-livetag' : 'hm-livetag quiet'}>
              <span className={working > 0 ? 'live-pulse c-ok' : 'live-pulse c-muted'} aria-hidden="true" />
              LIVE
            </span>
          </div>
          <p className="lv-sub">
            {working === 0
              ? 'Nobody is working on a task right now.'
              : `${working} crew ${working === 1 ? 'member' : 'members'} working right now.`}{' '}
            Everything they draft waits for a person.
          </p>
        </div>
        <div className="lv-view">
          {viewSwitch}
          {view === 'crew' ? (
            <Segmented
              label="Period"
              options={[
                { value: 'today', label: 'Today', href: '/app/live' },
                { value: 'week', label: 'Week', href: '/app/live?period=week' },
              ]}
              value={period}
            />
          ) : null}
        </div>
      </div>
    </header>
  );
  return (
    <LiveProvider after={data.afterEventId}>
      <AppScreen
        active="live"
        mainClassName="live"
        desktop={
          <>
            {header}
            {view === 'incoming' ? (
              <IncomingBoard initial={incoming} tz={tz} />
            ) : (
              <LiveBoard data={data} tz={tz} variant="desktop" waiting={waiting} />
            )}
          </>
        }
        mobile={{
          title: 'Live',
          back: { href: '/app/more', label: 'Back to More' },
          tabBar: true,
          body: (
            <div className="stack" style={{ gap: 14 }}>
              {viewSwitch}
              {view === 'incoming' ? (
                <IncomingBoard initial={incoming} tz={tz} />
              ) : (
                <LiveBoard data={data} tz={tz} variant="phone" />
              )}
            </div>
          ),
        }}
      />
    </LiveProvider>
  );
}
