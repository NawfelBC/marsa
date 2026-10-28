import { CREW } from '@marsa/core/crew';
import { ageLabel } from '@marsa/core/metrics';
import {
  Card,
  EmptyState,
  FilterChips,
  ListRow,
  MobileList,
  MobileListItem,
  Segmented,
} from '@marsa/ui/legacy';
import { Lock } from 'lucide-react';
import { tile } from '../../_components/approvals';
import { QueueScroll } from './workbench';
import { queueHref, shownFilters, type Queue, type QueueItem } from '../_lib/load';

// The queue (02 §2.5.1): department filter with counts, one row per approval, the selected one
// highlighted, and the ones the user cannot decide shown locked with who can.

/** A policy's history shows what became of each send. */
const STATE: Partial<Record<QueueItem['status'], string>> = {
  approved: 'sending',
  executing: 'sending',
  executed: 'sent',
  failed: 'failed',
  copied: 'copied',
  cancelled: 'withdrawn',
};

function meta(a: QueueItem, now: Date, selected: boolean) {
  const age = ageLabel(a.createdAt, now).replace(' minutes', ' min').replace(' minute', ' min');
  return (
    <span style={selected ? { color: 'var(--accent-text)' } : undefined}>
      {CREW[a.crewRoleKey].title} · {age}
      {a.status !== 'pending' ? ` · ${STATE[a.status] ?? a.status}` : null}
      {a.needs ? (
        <>
          {' · '}
          <Lock size={12} strokeWidth={2} aria-hidden="true" style={{ verticalAlign: '-1px' }} /> {a.needs}
        </>
      ) : null}
    </span>
  );
}

export function DepartmentFilter({ queue, variant }: { queue: Queue; variant: 'desktop' | 'mobile' }) {
  const filters = shownFilters(queue);
  const options = filters.map((d) => ({
    value: d.key,
    label: `${d.label} ${queue.counts[d.key]}`,
    href: queueHref(d.key),
  }));
  if (variant === 'mobile') {
    return (
      <FilterChips
        label="Department"
        items={filters.map((d) => ({
          label: d.label,
          count: queue.counts[d.key],
          href: queueHref(d.key),
          active: d.key === queue.dept,
        }))}
      />
    );
  }
  return (
    <div id="approval-filter">
      <Segmented label="Department" value={queue.dept} options={options} />
    </div>
  );
}

export function QueueList({ queue, selectedId }: { queue: Queue; selectedId: string | null }) {
  const n = queue.visible.length;
  return (
    <Card as="section" aria-label="Queue" padded={false} className="ap-queue">
      <div className="ap-queue-head">
        <span className="m-meta">
          {n} {n === 1 ? 'item' : 'items'}
        </span>
        <span className="m-meta">Newest first</span>
      </div>
      <div className="ap-queue-list" id="approval-queue-list">
        {n === 0 ? (
          <EmptyState>Nothing is waiting here.</EmptyState>
        ) : (
          queue.visible.map((a) => (
            <ListRow
              key={a.id}
              href={queueHref(queue.dept, a.id)}
              selected={a.id === selectedId}
              tile={tile(a)}
              meta={meta(a, queue.now, a.id === selectedId)}
              title={a.title}
              desc={a.summary}
            />
          ))
        )}
      </div>
      <QueueScroll />
      <p className="m-desc ap-queue-keys" aria-hidden="true">
        j / k move · a approve · e edit · r reject · / filter
      </p>
    </Card>
  );
}

export function QueueItems({ queue }: { queue: Queue }) {
  if (queue.visible.length === 0) return <EmptyState>Nothing is waiting here.</EmptyState>;
  return (
    <MobileList label="Approvals">
      {queue.visible.map((a) => (
        <MobileListItem
          key={a.id}
          tile={tile(a)}
          meta={meta(a, queue.now, false)}
          title={a.title}
          desc={a.summary}
          href={queueHref(queue.dept, a.id)}
        />
      ))}
    </MobileList>
  );
}
