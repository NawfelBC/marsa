'use client';

import { Button, cx } from '@marsa/ui';
import { useState, type CSSProperties } from 'react';
import type { MapData, MapMode, MapView } from './load';

// The shipment map (FEATURES-WOW §5, design/screens/ShipMap, PhoneMap). One SVG: the land as dots (a
// static asset generated from Natural Earth), each shipment's arc (sea solid, air dashed, road dotted,
// coloured by status) and marker, the ports and the pulsing hub. Selecting a shipment glows its arc and
// dims the rest. Above 60 shipments the arcs are lanes (thicker, with a count) until one is picked.

const VIEWS: Array<[MapView, string]> = [
  ['attention', 'Needs attention'],
  ['transit', 'In transit'],
  ['all', 'All'],
];
const MODES: Array<[MapMode, string]> = [
  ['all', 'All modes'],
  ['sea', 'Sea'],
  ['air', 'Air'],
  ['road', 'Road'],
];
const BADGE: Record<string, string> = {
  crit: 'b-crit',
  warn: 'b-warn',
  ok: 'b-ok',
  info: 'b-info',
  muted: 'b-muted',
};

function href(view: MapView, mode: MapMode) {
  const q = new URLSearchParams();
  if (view !== 'attention') q.set('view', view);
  if (mode !== 'all') q.set('mode', mode);
  const s = q.toString();
  return s ? `/app/map?${s}` : '/app/map';
}

const RATIO = 448 / 700;

function phoneBox(data: MapData, sel: MapData['shipments'][number] | null): string {
  const at = (code: string) => data.ports.find((p) => p.code === code) ?? null;
  const ends = sel ? sel.portCodes.map(at).filter((p): p is NonNullable<typeof p> => p !== null) : [];
  const hub = data.ports.find((p) => p.hub);
  let w = 700;
  let cx = hub?.x ?? 700;
  let cy = hub?.y ?? 357;
  if (ends.length === 2) {
    const [a, b] = ends as [(typeof ends)[number], (typeof ends)[number]];
    cx = (a.x + b.x) / 2;
    cy = (a.y + b.y) / 2;
    // The route spans ~70% of the width (and fits the height); a short route keeps the region around it.
    w = Math.max(520, Math.abs(a.x - b.x) / 0.7, Math.abs(a.y - b.y) / 0.6 / RATIO);
  }
  w = Math.min(w, 1400);
  const h = w * RATIO;
  const x = Math.min(Math.max(cx - w / 2, 0), 1400 - w);
  const y = Math.min(Math.max(cy - h / 2, 0), Math.max(0, 714 - h));
  return [x, y, w, h].map((v) => Math.round(v)).join(' ');
}

export function ShipmentMap({
  data,
  view,
  mode,
  variant,
}: {
  data: MapData;
  view: MapView;
  mode: MapMode;
  variant: 'desktop' | 'phone';
}) {
  const [lane, setLane] = useState<string | null>(null);
  const visible = data.lanes && !lane ? [] : data.shipments.filter((s) => !lane || s.laneKey === lane);
  const [selId, setSelId] = useState<string | null>(visible[0]?.id ?? data.shipments[0]?.id ?? null);
  const [zoom, setZoom] = useState(1);
  const sel = data.shipments.find((s) => s.id === selId) ?? null;
  const listed = data.lanes && !lane ? data.shipments : visible;

  // The phone frames the selected shipment's route, about 70% of the width (design/screens/PhoneMap),
  // at the design's 700 × 448 proportions; without a selection, half the world around the hub.
  const box = variant === 'phone' ? phoneBox(data, sel) : '0 0 1400 714';
  const svg = (
    <svg
      viewBox={box}
      preserveAspectRatio="xMidYMid slice"
      className="mp-svg"
      role="img"
      aria-label={`Map of ${data.shipments.length} shipments`}
    >
      <g
        style={
          {
            transform: `scale(${zoom})`,
            transformOrigin: '700px 357px',
            transition: 'transform .4s ease',
          } as CSSProperties
        }
      >
        <use href="/geo/world-dots.svg#land" className="mp-land" />
        {data.lanes && !lane
          ? data.lanes.map((l) => (
              <g key={l.key}>
                <path
                  d={l.arc}
                  className={cx('mp-arc', l.family, `s-${l.tone}`)}
                  style={{ strokeWidth: Math.min(1.5 + l.count * 0.6, 9) }}
                />
                <path
                  d={l.arc}
                  className="mp-hit"
                  onClick={() => setLane(l.key)}
                  role="button"
                  aria-label={`${l.count} shipments on this lane`}
                />
              </g>
            ))
          : visible.map((s) => (
              <path
                key={s.id}
                d={s.arc}
                className={cx(
                  'mp-arc',
                  s.family,
                  `s-${s.tone}`,
                  sel?.id === s.id ? 'sel' : sel ? 'dim' : null,
                )}
              />
            ))}
        {/* The selected shipment's direction of travel (design: .flow); still under reduced motion. */}
        {sel && (!data.lanes || lane) ? (
          <path d={sel.arc} className={cx('mp-flow', `s-${sel.tone}`)} aria-hidden="true" />
        ) : null}
        {data.ports.map((p) =>
          p.hub ? (
            <g key={p.code}>
              <circle cx={p.x} cy={p.y} r={7} className="mp-hubring" />
              <circle cx={p.x} cy={p.y} r={4} className="mp-hub" />
              <text x={p.x + 10} y={p.y + 16} className="mp-plab hub">
                {p.name}
              </text>
            </g>
          ) : (
            <g key={p.code}>
              <circle cx={p.x} cy={p.y} r={2.4} className="mp-port" />
              {/* Only the selected shipment's ports are named: every label at once piles up in the Gulf. */}
              {sel?.portCodes.includes(p.code) ? (
                <text x={p.x + 8} y={p.y + 4} className="mp-plab">
                  {p.name}
                </text>
              ) : null}
            </g>
          ),
        )}
        {visible.map((s) =>
          s.marker ? (
            <g
              key={s.id}
              className={cx('mp-mk', sel && sel.id !== s.id && 'dim')}
              onClick={() => setSelId(s.id)}
              role="button"
              aria-label={`${s.ref}: ${s.position}`}
            >
              {sel?.id === s.id || s.attention ? (
                <circle cx={s.marker.x} cy={s.marker.y} r={9} className={`mp-ring s-${s.tone}`} />
              ) : null}
              <circle cx={s.marker.x} cy={s.marker.y} r={4} className={`f-${s.tone} mp-dot`} />
            </g>
          ) : null,
        )}
      </g>
    </svg>
  );

  const card = sel ? (
    <section className="mp-card mp-ov mpanel" aria-label="Selected shipment">
      <div className="mp-card-top">
        <span className="num mp-card-ref">
          {sel.ref} · {sel.modeText}
        </span>
        <span className={cx('badge', BADGE[sel.tone])}>{sel.status}</span>
      </div>
      <div className="stack" style={{ gap: 2 }}>
        <span className="mp-route">{sel.route}</span>
        <span className="meta">{sel.customer ?? '—'}</span>
      </div>
      <div className="stack" style={{ gap: 8 }}>
        <div className="mp-trk" aria-hidden="true">
          <b style={{ transform: `scaleX(${sel.progress ?? 0})` }} />
          {sel.progress !== null ? <i style={{ left: `${Math.round(sel.progress * 100)}%` }} /> : null}
        </div>
        <div className="mp-trk-l">
          <span>{sel.from}</span>
          <span className="num">{sel.progress !== null ? `${Math.round(sel.progress * 100)}%` : '—'}</span>
          <span>{sel.to}</span>
        </div>
        <span className="meta">{sel.position}</span>
      </div>
      <div className="mp-facts">
        <div>
          <div className="meta">Key date</div>
          <div className="num">{sel.keyDate}</div>
        </div>
        <div>
          <div className="meta">Handled by</div>
          <div>{sel.owner}</div>
        </div>
      </div>
      <Button variant="primary" href={`/app/shipments/${sel.ref}`}>
        Open shipment
      </Button>
    </section>
  ) : null;

  if (variant === 'phone')
    return (
      <div className="mp-phone">
        <div className="mp-wrap phone">{svg}</div>
        <section className="mp-psheet" aria-label="Selected shipment">
          <span className="mp-grab" aria-hidden="true" />
          {sel ? (
            <>
              <div className="mp-card-top">
                <span className="num mp-card-ref">
                  {sel.ref} · {sel.modeText}
                </span>
                <span className={cx('badge', BADGE[sel.tone])}>{sel.status}</span>
              </div>
              <div className="stack" style={{ gap: 2 }}>
                <span className="mp-route">{sel.route}</span>
                <span className="meta">{[sel.customer, sel.keyDate].filter(Boolean).join(' · ')}</span>
              </div>
              <div className="mp-trk" aria-hidden="true">
                <b style={{ transform: `scaleX(${sel.progress ?? 0})` }} />
                {sel.progress !== null ? <i style={{ left: `${Math.round(sel.progress * 100)}%` }} /> : null}
              </div>
              <span className="meta">{sel.position}</span>
              <Button variant="primary" size="lg" href={`/app/shipments/${sel.ref}`} className="mp-pgo">
                Open shipment
              </Button>
            </>
          ) : (
            <p className="meta" style={{ margin: 0 }}>
              No shipment in this view.
            </p>
          )}
          <div className="mp-pchips" role="group" aria-label="Shipments on the map">
            {listed.slice(0, 12).map((s) => (
              <button
                key={s.id}
                type="button"
                className={cx('mp-pchip', s.id === sel?.id && 'on')}
                aria-pressed={s.id === sel?.id}
                onClick={() => setSelId(s.id)}
              >
                <i className={`f-${s.tone}`} />
                <span className="num">{s.ref}</span>
              </button>
            ))}
          </div>
        </section>
      </div>
    );

  return (
    <div className="mp-wrap">
      {svg}
      <header className="mp-ov mp-head">
        <div className="mpanel mp-sum">
          <h1 className="mp-title">Map</h1>
          <span className="mp-sep" aria-hidden="true" />
          <span className="meta">
            <strong className="num">{data.counts.active}</strong> active
          </span>
          <span className="meta">
            <strong className="num c-crit">{data.counts.attention}</strong> need attention
          </span>
          <span className="meta">
            <strong className="num">{data.counts.inTransit}</strong> in transit
          </span>
        </div>
        <div className="mpanel mp-filters">
          <div className="seg" role="group" aria-label="Show">
            {VIEWS.map(([v, label]) => (
              <a
                key={v}
                href={href(v, mode)}
                className={v === view ? 'on' : undefined}
                aria-current={v === view ? 'true' : undefined}
              >
                {label}
              </a>
            ))}
          </div>
          <div className="seg" role="group" aria-label="Mode">
            {MODES.map(([m, label]) => (
              <a
                key={m}
                href={href(view, m)}
                className={m === mode ? 'on' : undefined}
                aria-current={m === mode ? 'true' : undefined}
              >
                {label}
              </a>
            ))}
          </div>
        </div>
      </header>
      <section className="mp-ov mpanel mp-list" aria-label="Shipments on the map">
        <div className="mp-list-h">
          <span>{lane ? 'This lane' : 'On the map'}</span>
          {lane ? (
            <button type="button" className="lnk" onClick={() => setLane(null)}>
              All lanes
            </button>
          ) : (
            <span className="meta">
              {listed.length} of {data.counts.active}
            </span>
          )}
        </div>
        <div className="mp-list-rows">
          {listed.length === 0 ? (
            <p className="meta" style={{ margin: 0, padding: 14 }}>
              No shipment in this view.
            </p>
          ) : (
            listed.slice(0, 40).map((s) => (
              <button
                key={s.id}
                type="button"
                className={cx('mp-lrow', s.id === sel?.id && 'on')}
                onClick={() => {
                  setSelId(s.id);
                  if (data.lanes) setLane(s.laneKey);
                }}
                aria-pressed={s.id === sel?.id}
              >
                <span className={`mp-ldot f-${s.tone}`} />
                <span className="mp-lmain">
                  <span className="mp-lrow1">
                    <span className="num">{s.ref}</span>
                    <span className="meta">{s.keyDate}</span>
                  </span>
                  <span className="meta">{s.route}</span>
                </span>
              </button>
            ))
          )}
        </div>
      </section>
      <div className="mp-ov mpanel mp-zoom">
        <button
          className="mp-zb"
          type="button"
          aria-label="Zoom in"
          onClick={() => setZoom((z) => Math.min(3, z * 1.4))}
        >
          +
        </button>
        <span className="mp-zsep" aria-hidden="true" />
        <button
          className="mp-zb"
          type="button"
          aria-label="Zoom out"
          onClick={() => setZoom((z) => Math.max(1, z / 1.4))}
        >
          −
        </button>
      </div>
      {card}
      <div className="mp-ov mpanel mp-legend">
        <div className="cluster" style={{ gap: 14 }}>
          <span className="mp-lg">
            <svg width="22" height="6" aria-hidden="true">
              <path d="M1 3h20" className="mp-arc sea s-muted" />
            </svg>
            Sea
          </span>
          <span className="mp-lg">
            <svg width="22" height="6" aria-hidden="true">
              <path d="M1 3h20" className="mp-arc air s-muted" />
            </svg>
            Air
          </span>
          <span className="mp-lg">
            <svg width="22" height="6" aria-hidden="true">
              <path d="M1 3h20" className="mp-arc road s-muted" />
            </svg>
            Road
          </span>
        </div>
        <div className="cluster" style={{ gap: 12 }}>
          <span className="st c-crit">
            <i />
            Blocking
          </span>
          <span className="st c-warn">
            <i />
            Check
          </span>
          <span className="st c-ok">
            <i />
            On track
          </span>
          <span className="st c-info">
            <i />
            Planned
          </span>
        </div>
        <span className="meta">
          Positions from the latest milestone, else estimated from the schedule
          {data.counts.unplaced > 0 ? ` · ${data.counts.unplaced} without known ports` : ''}
        </span>
      </div>
    </div>
  );
}
