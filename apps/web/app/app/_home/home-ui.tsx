'use client';

import { CREW } from '@marsa/core/crew';
import { formatMoney } from '@marsa/core/format';
import { nearDay } from '@marsa/core/geo';
import { localDateString } from '@marsa/core/time';
import { CountUp, cx } from '@marsa/ui';
import { useHomeLive } from './home-live';

// Home's live pieces (FEATURES-WOW §7, design/screens/Main, PhoneHome): the Protected figure, "Just
// finished" and its header. Each reads the paced state from HomeLive.

/** Money protected today: counts up when a catch arrives (paced, never with another change). */
export function ProtectedNumber({ currency }: { currency: string }) {
  const { money } = useHomeLive();
  return (
    <div className={cx('hm-dnum', money.today === 0 && 'zero')}>
      <small className="cur">{currency}</small>
      <CountUp value={money.today} format={{ kind: 'amount', currency }} />
    </div>
  );
}

/** "protected today · AED 18,640 this month" ("today · …" on the phone). */
export function ProtectedLabel({ currency, phone }: { currency: string; phone: boolean }) {
  const { money } = useHomeLive();
  return (
    <div className="hm-dlbl">
      {phone ? 'today' : 'protected today'} <span>· {formatMoney(money.month, currency)} this month</span>
    </div>
  );
}

const clockTime = (iso: string, tz: string) =>
  new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: tz,
  }).format(new Date(iso));

/** "Your crew · 571 tasks today · Watch live →", or "Your crew is quiet right now · last task 08:55". */
export function CrewHead({
  tz,
  now,
  lastTaskAt,
  phone,
}: {
  tz: string;
  now: string;
  lastTaskAt: string | null;
  phone: boolean;
}) {
  const { tasksToday, quiet, finished } = useHomeLive();
  const live = (
    <a href="/app/live" className="lnk">
      {phone ? 'Live' : 'Watch live →'}
    </a>
  );
  if (quiet) {
    const last = finished[0]?.at ?? lastTaskAt;
    const today = last && localDateString(new Date(last), tz) === localDateString(new Date(now), tz);
    const when = last
      ? `${today ? '' : `${nearDay(new Date(last), new Date(now), tz)} `}${clockTime(last, tz)}`
      : null;
    return (
      <span className="m">
        <span className="hm-qdot still" aria-hidden="true" />
        {phone ? 'Quiet right now' : 'Your crew is quiet right now'}
        {when ? ` · last task ${when}` : ''} · {live}
      </span>
    );
  }
  const tasks = `${tasksToday.toLocaleString('en-US')} ${tasksToday === 1 ? 'task' : 'tasks'} today`;
  return (
    <span className="m">
      <span className="hm-qdot" aria-hidden="true" />
      {phone ? tasks : `Your crew · ${tasks}`} · {live}
    </span>
  );
}

/** The crew's last tasks, newest first; a new one slides in at the top (one at a time, paced). */
export function JustFinished({ tz, limit }: { tz: string; limit: number }) {
  const { finished } = useHomeLive();
  const shown = finished.slice(0, limit);
  return (
    // One live region that stays mounted, so a task sliding in is announced.
    <ul className="hm-lst jf" aria-live="polite">
      {shown.length === 0 ? (
        <li className="hm-li quiet">Nothing finished yet today.</li>
      ) : (
        shown.map((f) => {
          const body = (
            <>
              <span className="t">{clockTime(f.at, tz)}</span>
              <span className="x">
                <strong>{CREW[f.roleKey].title}</strong> {f.line}
              </span>
            </>
          );
          return (
            <li key={f.key}>
              {f.href ? (
                <a href={f.href} className={cx('hm-li jf', f.fresh && 'fresh')}>
                  {body}
                </a>
              ) : (
                <div className={cx('hm-li jf', f.fresh && 'fresh')}>{body}</div>
              )}
            </li>
          );
        })
      )}
    </ul>
  );
}
