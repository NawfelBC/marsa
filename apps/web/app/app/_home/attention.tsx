import { cx, ModeGlyph } from '@marsa/ui';
import type { AttentionCard } from './load';

// One card per shipment that needs attention (FEATURES-WOW §7, design/screens/Main and PhoneHome): the
// route line with the badge where the shipment is (milestone, else the schedule, the title says which),
// the issue in its status colour and the crew member handling it.

export function AttentionCards({ cards, phone = false }: { cards: AttentionCard[]; phone?: boolean }) {
  return (
    <div className={phone ? 'hm-pcards' : 'hm-bcards'} role="list">
      {cards.map((c) => (
        <a
          key={c.id}
          href={`/app/shipments/${c.ref}`}
          className={cx('hm-bcard', `hm-t-${c.tone}`)}
          role="listitem"
          aria-label={`${c.ref}, ${c.origin} to ${c.destination}: ${c.issue}`}
        >
          <span className="hm-bc1">
            <span className="hm-bref">
              <i />
              {c.ref}
            </span>
            <span className="hm-bmode">{c.mode}</span>
          </span>
          <span className="hm-broute">
            {c.origin} <span className="arr">→</span> {c.destination}
          </span>
          <span className={cx('hm-rt', !c.route.booked && 'dashed')} title={c.route.title}>
            <span className="hm-rfill" style={{ transform: `scaleX(${c.route.progress})` }} />
            <span className="hm-rend" />
            <span className="hm-rend" />
            <span className="hm-rglyph" style={{ left: `${Math.round(c.route.progress * 100)}%` }}>
              <ModeGlyph glyph={c.route.glyph} />
            </span>
          </span>
          <span className="hm-rlab">
            <span>{c.route.from}</span>
            <span>{c.route.to}</span>
          </span>
          <span className="hm-biss">{c.issue}</span>
          <span className="hm-bwho">
            <span>{c.who}</span>
            <span className="hm-bopen">Open →</span>
          </span>
        </a>
      ))}
    </div>
  );
}
