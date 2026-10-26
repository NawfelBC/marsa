import { CREW } from '@marsa/core/crew';
import { ageLabel } from '@marsa/core/metrics';
import { Card, EmptyState, FilterChips, ListRow, MobileList, MobileListItem, Segmented } from '@marsa/ui';
import { Lock } from 'lucide-react';
import { tile } from '../../_components/approvals';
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
  return (
    <Card
      as="section"
      aria-label="Queue"
      padded={false}
      style={{
        flex: '1 1 340px',
        maxWidth: 420,
        minWidth: 0,
        padding: 12,
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
      }}
    >
      {queue.visible.length === 0 ? (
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
            style={{ alignItems: 'flex-start' }}
          />
        ))
      )}
      <p className="m-desc" style={{ margin: '8px 4px 0' }} aria-hidden="true">
        j / k next and previous · a approve · e edit · r reject · / filter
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
