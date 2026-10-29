import { agoLabel } from '@marsa/core/metrics';
import {
  FREE_DAYS_SOURCE_WORDS,
  freeTimeChip,
  milestoneTitle,
  SOURCE_WORDS,
  type Clock,
  type StoredMilestone,
} from '@marsa/core/tracking';
import { formatMoney } from '@marsa/core/format';
import { Section, StatusDot, Timeline } from '@marsa/ui';

// Tracking on the shipment page (FEATURES-WOW §6.3): the milestones (actual solid, estimated hollow, the
// source on hover) and each container's free time with where its free days came from. Gaps are shown as
// gaps: no milestone means no line, free time unknown says so.

const dateTime = (m: StoredMilestone, tz: string) =>
  new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(m.dateOnly ? {} : { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' as const }),
    timeZone: tz,
  })
    .format(m.at)
    .replace(',', '');

const day = (date: string) =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
    .format(new Date(`${date}T12:00:00Z`))
    .replace(',', '');

export function MilestoneTimeline({
  milestones,
  now,
  tz,
}: {
  milestones: StoredMilestone[];
  now: Date;
  tz: string;
}) {
  if (milestones.length === 0) return null;
  const latest = [...milestones].sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime())[0]!;
  return (
    <Section
      title="Milestones"
      className="sd-rail"
      action={
        <span className="meta">
          Last update {agoLabel(latest.receivedAt, now)} · {SOURCE_WORDS[latest.source]}
        </span>
      }
    >
      <Timeline
        label="Transport milestones"
        items={milestones.map((m, i) => ({
          id: `${m.kind}-${i}`,
          title: milestoneTitle(m),
          meta: [
            dateTime(m, tz),
            m.containerNumber,
            m.vessel ? `${m.vessel}${m.voyage ? ` ${m.voyage}` : ''}` : m.flight,
            m.classifier === 'actual' ? null : 'estimated',
          ]
            .filter(Boolean)
            .join(' · '),
          state: m.classifier === 'actual' ? ('done' as const) : ('expected' as const),
          hint: `From the ${SOURCE_WORDS[m.source]}: “${m.evidence.quote}”`,
        }))}
      />
    </Section>
  );
}

/** One line per container clock that has started; nothing when no container reached the port. */
export function FreeTimeRows({ clocks }: { clocks: Clock[] }) {
  const shown = clocks.filter((c) => c.status !== 'not_started');
  if (shown.length === 0) return null;
  return (
    <Section title="Free time" className="sd-rail">
      <dl className="kv">
        {shown.map((c) => {
          const chip = c.status === 'running' || c.status === 'unknown' ? freeTimeChip(c) : null;
          const what = c.kind === 'demurrage' ? 'Demurrage' : 'Detention';
          return (
            <div key={`${c.container}-${c.kind}`} className="kv-row">
              <dt>
                {what} <span className="mono">{c.container}</span>
              </dt>
              <dd>
                {c.status === 'unknown' ? (
                  <StatusDot tone="warn">Free time unknown · ask the carrier</StatusDot>
                ) : (
                  <span className="stack" style={{ gap: 2 }}>
                    <span>
                      Last free day {day(c.lastFreeDay!)}
                      {chip ? (
                        <>
                          {' · '}
                          <StatusDot tone={chip.tone === 'crit' ? 'crit' : 'warn'}>{chip.label}</StatusDot>
                        </>
                      ) : c.status === 'stopped' ? (
                        c.daysOver > 0 ? (
                          ` · ended ${c.daysOver} days over`
                        ) : (
                          ' · ended in time'
                        )
                      ) : null}
                    </span>
                    <span className="meta">
                      {c.freeDays!.days} free days {FREE_DAYS_SOURCE_WORDS[c.freeDays!.source]}
                      {c.rate ? ` · ${formatMoney(c.rate.amountMinor, c.rate.currency)} a day after` : ''}
                      {c.costMinor && c.costMinor > 0 && c.rate
                        ? ` · ${formatMoney(c.costMinor, c.rate.currency)} so far`
                        : ''}
                    </span>
                  </span>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
    </Section>
  );
}
