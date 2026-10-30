import type { DoorWords, HomeDoor } from '@marsa/core/home';
import { cx, ModeGlyph } from '@marsa/ui';
import { ArrowRight, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { ProtectedLabel, ProtectedNumber } from './home-ui';
import type { HomeData } from './load';

// The three doors (FEATURES-WOW §7, design/screens/Main and PhoneHome): Decide, Watch and Protected. Each
// whole card is one link; the visual beside the number is decoration (aria-hidden), the words carry it.

/** The design's sparkline boxes: 250 × 92 on desktop, 108 × 56 on the phone. */
const SPARK_VIEW = { desktop: '0 0 250 92', phone: '0 0 108 56' } as const;

function Door({
  href,
  tag,
  tone,
  quiet,
  phone,
  visual,
  children,
  rise,
}: {
  href: string;
  tag: string;
  tone?: 'acc' | 'ok';
  quiet: boolean;
  phone: boolean;
  visual: ReactNode;
  children: ReactNode;
  rise: number;
}) {
  const vis = (
    <div className="hm-dvis" aria-hidden="true">
      {visual}
    </div>
  );
  return (
    <a href={href} className={cx('hm-door', tone, quiet && 'quiet', 'hm-rise', `hm-r${rise}`)}>
      {phone ? (
        <>
          <div className="hm-dtx">
            <span className="hm-dtag">
              {tag}
              <ChevronRight size={13} strokeWidth={2.2} aria-hidden />
            </span>
            {children}
          </div>
          {vis}
        </>
      ) : (
        <>
          <div className="hm-dtop">
            <span className="hm-dtag">{tag}</span>
            <span className="hm-darr" aria-hidden="true">
              <ArrowRight size={14} strokeWidth={2} />
            </span>
          </div>
          {vis}
          {children}
        </>
      )}
    </a>
  );
}

function Words({ w, phone }: { w: DoorWords; phone: boolean }) {
  return (
    <>
      <div className={cx('hm-dnum', w.value.length > 6 && 'words')}>
        {w.before ? <small>{w.before}</small> : null}
        {w.value}
        {w.unit ? <small>{w.unit}</small> : null}
      </div>
      <div className="hm-dlbl">
        {phone ? w.phoneLabel : w.label}
        {w.sub ? <span> · {w.sub}</span> : null}
      </div>
    </>
  );
}

function Check() {
  return (
    <svg className="hm-check" viewBox="0 0 104 104" fill="none" stroke="currentColor" aria-hidden="true">
      <circle cx="52" cy="52" r="48" strokeWidth="2.5" />
      <path d="M34 53l12 12 24-26" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Papers() {
  return (
    <div className="hm-papers">
      <i />
      <i />
      <i />
    </div>
  );
}

function Route({ route, phone }: { route: NonNullable<HomeData['urgent']>; phone: boolean }) {
  return (
    <div className="hm-route">
      <span className="dash" />
      <span className="track">
        <span className="done" style={{ transform: `scaleX(${route.progress})` }} />
      </span>
      <span className="pt a" />
      <span className="pt b" />
      <span className="track">
        <span className="mover" style={{ transform: `translateX(${route.progress * 100}%)` }}>
          <span className="shp">
            <ModeGlyph glyph={route.glyph} size={phone ? 13 : 16} />
          </span>
        </span>
      </span>
      <span className="lab a">{route.origin}</span>
      <span className="lab b">{route.destination}</span>
    </div>
  );
}

function Spark({ spark, phone }: { spark: HomeData['spark']; phone: boolean }) {
  const s = phone ? spark.phone : spark.desktop;
  const view = phone ? SPARK_VIEW.phone : SPARK_VIEW.desktop;
  // Both layouts are in the page at once (CSS shows one), so each gradient has its own id.
  const fill = phone ? 'hm-spark-fill-p' : 'hm-spark-fill-d';
  return (
    <div className="hm-spark">
      <div className="wipe">
        <div>
          <svg viewBox={view} aria-hidden="true">
            <defs>
              <linearGradient id={fill} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="var(--ok)" stopOpacity="0.22" />
                <stop offset="1" stopColor="var(--ok)" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path className="ar" d={s.area} fill={`url(#${fill})`} />
            <path className="lnp" d={s.line} />
          </svg>
        </div>
      </div>
      <svg className="tip" viewBox={view} aria-hidden="true">
        <circle className="endr" cx={s.end.x} cy={s.end.y} r={phone ? 5 : 6} />
        <circle className="end" cx={s.end.x} cy={s.end.y} r={phone ? 3.2 : 4} />
      </svg>
    </div>
  );
}

export function Doors({ home, phone }: { home: HomeData; phone: boolean }) {
  const doors: Record<HomeDoor, (rise: number) => ReactNode> = {
    decide: (rise) => (
      <Door
        href="/app/approvals"
        tag="Decide"
        tone="acc"
        quiet={home.decide.quiet}
        phone={phone}
        rise={rise}
        visual={home.decide.quiet ? <Check /> : <Papers />}
      >
        <Words w={home.decide} phone={phone} />
      </Door>
    ),
    watch: (rise) => (
      <Door
        // Nothing needs attention: the whole list, not an empty tab.
        href={home.watch.quiet ? '/app/shipments' : '/app/shipments?attention=1'}
        tag="Watch"
        quiet={home.watch.quiet}
        phone={phone}
        rise={rise}
        visual={home.urgent ? <Route route={home.urgent} phone={phone} /> : <Check />}
      >
        <Words w={home.watch} phone={phone} />
        {home.urgent ? <span className="sr-only">Most urgent: {home.urgent.title}</span> : null}
      </Door>
    ),
    protected: (rise) => (
      <Door
        href="/app/results"
        tag="Protected"
        tone="ok"
        quiet={false}
        phone={phone}
        rise={rise}
        visual={<Spark spark={home.spark} phone={phone} />}
      >
        <ProtectedNumber currency={home.currency} />
        <ProtectedLabel currency={home.currency} phone={phone} />
      </Door>
    ),
  };
  return (
    <ul className="hm-doors" aria-label="Today">
      {home.order.map((d, i) => (
        <li key={d}>{doors[d](i + 2)}</li>
      ))}
    </ul>
  );
}
