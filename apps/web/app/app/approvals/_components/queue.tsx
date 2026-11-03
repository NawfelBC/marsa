import { CREW } from '@marsa/core/crew';
import { ageLabel } from '@marsa/core/metrics';
import { EmptyState, FilterChips, Kbd } from '@marsa/ui';
import { Lock } from 'lucide-react';
import Link from 'next/link';
import { ListScroll } from '../../_components/list-scroll';
import { queueHref, shownFilters, type Queue, type QueueItem } from '../_lib/load';

// The queue (02 §2.5.1, design/screens/Approvals and PhoneApprovals): the team filter with counts, one row
// per approval, the open one highlighted, and the ones this person cannot decide shown locked with who can.

/** A policy's history shows what became of each send. */
const STATE: Partial<Record<QueueItem['status'], string>> = {
  approved: 'sending',
  executing: 'sending',
  executed: 'sent',
  failed: 'failed',
  copied: 'copied',
  cancelled: 'withdrawn',
};

const age = (a: QueueItem, now: Date) =>
  ageLabel(a.createdAt, now).replace(' minutes', ' min').replace(' minute', ' min');

/** Who drafted it, and why it is not this person's to decide. */
function who(a: QueueItem) {
  return (
    <>
      {CREW[a.crewRoleKey].title}
      {a.status !== 'pending' ? ` · ${STATE[a.status] ?? a.status}` : null}
      {a.needs ? (
        <>
          {' · '}
          <Lock size={12} strokeWidth={2} aria-hidden="true" style={{ verticalAlign: '-1px' }} /> {a.needs}
        </>
      ) : null}
    </>
  );
}

/** The accent dot: waiting for this person. Grey: someone else's, or already decided. */
const needsYou = (a: QueueItem) => a.status === 'pending' && a.decidable;

export function DepartmentFilter({ queue, variant }: { queue: Queue; variant: 'desktop' | 'mobile' }) {
  const filters = shownFilters(queue);
  if (variant === 'mobile') {
    return (
      <FilterChips
        label="Filter by team"
        items={filters.map((d) => ({
          key: d.key,
          label: d.label,
          count: queue.counts[d.key],
          href: queueHref(d.key),
          active: d.key === queue.dept,
        }))}
      />
    );
  }
  return (
    <nav className="chips" id="approval-filter" aria-label="Filter by team">
      {filters.map((d) => (
        <a
          key={d.key}
          href={queueHref(d.key)}
          className={d.key === queue.dept ? 'chip on' : 'chip'}
          aria-current={d.key === queue.dept ? 'true' : undefined}
        >
          {d.label} <span className="num">{queue.counts[d.key]}</span>
        </a>
      ))}
    </nav>
  );
}

export function QueueList({ queue, selectedId }: { queue: Queue; selectedId: string | null }) {
  return (
    <section aria-label="Queue" className="aq-col">
      <div className="aq-list" id="approval-queue-list">
        {queue.visible.length === 0 ? (
          <EmptyState title="Nothing here">Nothing is waiting in this team.</EmptyState>
        ) : (
          queue.visible.map((a) => {
            const on = a.id === selectedId;
            return (
              // A client-side navigation, so the queue stays put while the detail beside it changes.
              <Link
                key={a.id}
                href={queueHref(queue.dept, a.id)}
                prefetch={false}
                scroll={false}
                className={on ? 'q on' : 'q'}
                aria-current={on ? 'true' : undefined}
              >
                <span className={needsYou(a) ? 'q-dot accent' : 'q-dot'} aria-hidden="true" />
                <span className="q-main">
                  <span className="q-top">
                    <span className="q-title">{a.title}</span>
                    <span className="meta num">{age(a, queue.now)}</span>
                  </span>
                  {a.summary ? <span className="meta">{a.summary}</span> : null}
                  <span className="meta">{who(a)}</span>
                </span>
              </Link>
            );
          })
        )}
      </div>
      <ListScroll listId="approval-queue-list" rowSelector="a.q" />
      <p className="ap-keys" aria-hidden="true">
        <span>
          <Kbd>J</Kbd>
          <Kbd>K</Kbd> move
        </span>
        <span>
          <Kbd>A</Kbd> approve
        </span>
        <span>
          <Kbd>E</Kbd> edit
        </span>
        <span>
          <Kbd>R</Kbd> reject
        </span>
      </p>
    </section>
  );
}

export function QueueItems({ queue }: { queue: Queue }) {
  if (queue.visible.length === 0)
    return (
      <div className="group">
        <EmptyState title="Nothing here">Nothing is waiting in this team.</EmptyState>
      </div>
    );
  return (
    <section className="group" aria-label="Waiting for approval">
      {queue.visible.map((a) => (
        <a key={a.id} href={queueHref(queue.dept, a.id)} className="item tall">
          <span className={needsYou(a) ? 'q-dot accent' : 'q-dot'} aria-hidden="true" />
          <span className="row-main">
            <span className="q-title-m">{a.title}</span>
            {a.summary ? <span className="meta">{a.summary}</span> : null}
            <span className="meta">
              {who(a)} · {age(a, queue.now)}
            </span>
          </span>
        </a>
      ))}
    </section>
  );
}
