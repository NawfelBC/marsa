import type { ComingItem } from '@marsa/core/home';
import { cx } from '@marsa/ui';

// Coming up (FEATURES-WOW §7): arrivals, sailings, cargo-ready dates and free-time deadlines, each linked
// to its shipment or quote. The order and the words come from core `comingUp`.

export function ComingUp({ items }: { items: ComingItem[] }) {
  return (
    <ul className="hm-lst">
      {items.length === 0 ? (
        <li className="hm-li quiet">No arrivals, sailings or free-time deadlines this week.</li>
      ) : (
        items.map((c) => (
          <li key={c.key}>
            <a href={c.href} className="hm-li">
              <span className={cx('d', c.tone)} aria-hidden="true" />
              <span className="x">
                {c.tone === 'crit' ? <span className="sr-only">Urgent: </span> : null}
                <strong>{c.subject}</strong> {c.text}
              </span>
              <span className={cx('w', c.deadline && 'o')}>{c.when}</span>
            </a>
          </li>
        ))
      )}
    </ul>
  );
}
