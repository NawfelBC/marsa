'use client';

import type { Segment, TraceItem, TraceSource } from '@marsa/core/evidence-trace';
import { cx, Dialog, usePrefersReducedMotion } from '@marsa/ui';
import { Check } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

// Where every number came from (FEATURES-WOW §8, design/screens/Approvals, PhoneApproval): the draft's
// numbers marked, each linked to the stored evidence it came from. On open the traced numbers play through
// once (3.5 s each), then stop; hovering takes over at any time; reduced motion shows the first trace and
// nothing moves. Only numbers with evidence are marked, and the footer counts honestly.

const STEP_MS = 3500;

export function EvidenceBoard({
  segments,
  items,
  sources,
  traced,
  total,
  checks,
  draftLabel,
  variant,
}: {
  segments: Segment[];
  items: TraceItem[];
  sources: TraceSource[];
  traced: number;
  total: number;
  checks: Array<{ label: string; ok: boolean }>;
  draftLabel: string;
  variant: 'desktop' | 'phone';
}) {
  const order = segments.filter((s) => s.traceId).map((s) => s.traceId!);
  const reduced = usePrefersReducedMotion();
  const [active, setActive] = useState<string | null>(order[0] ?? null);
  const [touched, setTouched] = useState(false);
  const [sheet, setSheet] = useState<string | null>(null);
  const board = useRef<HTMLDivElement>(null);
  const [wire, setWire] = useState<{ d: string; key: string } | null>(null);

  // The one-time play-through: real traces, in the draft's order, at a calm pace.
  useEffect(() => {
    if (reduced || touched || variant === 'phone' || order.length < 2) return;
    let i = 0;
    const t = setInterval(() => {
      i++;
      if (i >= order.length) {
        clearInterval(t);
        setActive(order[0] ?? null);
        return;
      }
      setActive(order[i]!);
    }, STEP_MS);
    return () => clearInterval(t);
    // `order` is derived from props that do not change while the page is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduced, touched, variant]);

  const item = items.find((i) => i.id === active) ?? null;
  const source = item ? sources.find((s) => s.id === item.sourceId) : null;

  // The connector: from the marked number to its source row, measured on the page (no layout change).
  useLayoutEffect(() => {
    if (variant === 'phone' || !board.current || !item) return setWire(null);
    const root = board.current.getBoundingClientRect();
    const mark = board.current.querySelector<HTMLElement>(`[data-trace="${item.id}"]`);
    const row = board.current.querySelector<HTMLElement>(`[data-row="${CSS.escape(item.rowId)}"]`);
    if (!mark || !row) return setWire(null);
    const a = mark.getBoundingClientRect();
    const b = row.getBoundingClientRect();
    const x1 = a.right - root.left + 4;
    const y1 = a.top + a.height / 2 - root.top;
    const x2 = b.left - root.left - 4;
    const y2 = b.top + b.height / 2 - root.top;
    const mid = (x1 + x2) / 2;
    setWire({
      d: `M${x1} ${y1} C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`,
      key: `${item.id}-${Math.round(y1)}-${Math.round(y2)}`,
    });
  }, [item, variant]);

  const pick = (id: string) => {
    setTouched(true);
    setActive(id);
    if (variant === 'phone') setSheet(id);
  };
  const sheetItem = items.find((i) => i.id === sheet) ?? null;
  const sheetSource = sheetItem ? sources.find((s) => s.id === sheetItem.sourceId) : null;

  const draft = (
    <div className="ev-draft">
      <div className="ev-pane-h">
        <b>Draft reply</b>
        <span>{draftLabel}</span>
      </div>
      <div className="ev-text">
        {segments.map((s, i) =>
          s.traceId ? (
            <button
              key={i}
              type="button"
              data-trace={s.traceId}
              className={cx('ev-mark', s.traceId === active && 'on')}
              onMouseEnter={variant === 'desktop' ? () => pick(s.traceId!) : undefined}
              onFocus={variant === 'desktop' ? () => pick(s.traceId!) : undefined}
              onClick={() => pick(s.traceId!)}
              aria-label={`${s.text}: where this came from`}
            >
              {s.text}
            </button>
          ) : (
            <span key={i}>{s.text}</span>
          ),
        )}
      </div>
    </div>
  );

  const sourceCards = (
    <div className="ev-sources">
      {sources.map((src) => (
        <section
          key={src.id}
          className={cx('ev-src', source && source.id !== src.id && 'dim', source?.id === src.id && 'on')}
          aria-label={src.label}
        >
          <span className="ev-src-l">{src.label}</span>
          {src.rows.map((r) => (
            <div
              key={r.id}
              data-row={r.id}
              className={cx('ev-row', item?.rowId === r.id && 'on', src.kind === 'email' && 'quote')}
            >
              <span>{src.kind === 'email' ? `“${r.text}”` : r.text}</span>
              {r.value ? <span className="num">{r.value}</span> : null}
            </div>
          ))}
        </section>
      ))}
    </div>
  );

  const footer = (
    <div className="ev-foot">
      <ul className="ev-cks reveal-list">
        {checks.map((c, i) => (
          <li
            key={c.label}
            className={cx('reveal-item', c.ok ? 'ok' : 'warn')}
            style={{ ['--reveal-delay' as string]: `${i * 120}ms` }}
          >
            <Check size={13} strokeWidth={2.2} aria-hidden="true" />
            {c.label}
          </li>
        ))}
      </ul>
      <div className="ev-proof">
        {traced === total ? 'Every number came from your data' : 'Numbers traced to your data'} ·{' '}
        <b className="num">
          {traced} of {total}
        </b>{' '}
        traced
      </div>
    </div>
  );

  if (variant === 'phone')
    return (
      <section className="ev-phone" aria-label="Draft and where its numbers came from">
        {draft}
        <p className="meta" style={{ margin: 0 }}>
          Tap a highlighted number to see where it came from.
        </p>
        {footer}
        <Dialog open={sheetItem !== null} onClose={() => setSheet(null)} title="Where this came from">
          {sheetItem && sheetSource ? (
            <div className="stack" style={{ gap: 10 }}>
              <p style={{ margin: 0 }}>
                <b className="num">{sheetItem.text}</b> · {sheetItem.note}
              </p>
              <section className="ev-src on" aria-label={sheetSource.label}>
                <span className="ev-src-l">{sheetSource.label}</span>
                {sheetSource.rows.map((r) => (
                  <div key={r.id} className={cx('ev-row', r.id === sheetItem.rowId && 'on')}>
                    <span>{sheetSource.kind === 'email' ? `“${r.text}”` : r.text}</span>
                    {r.value ? <span className="num">{r.value}</span> : null}
                  </div>
                ))}
              </section>
            </div>
          ) : null}
        </Dialog>
      </section>
    );

  return (
    <section className="ev-board-wrap" aria-label="Draft and where its numbers came from">
      <div className="ev-trace" aria-live="polite">
        <span className="live-pulse c-accent" aria-hidden="true" />
        {item && source ? (
          <span key={item.id} className="fade-up">
            <b className="num">{item.text}</b>
            <span className="ev-arrow" aria-hidden="true">
              ←
            </span>
            {item.note}
            <span className="meta"> · </span>
            <span className="ev-trace-src">{source.label}</span>
          </span>
        ) : (
          <span className="meta">No number in this draft has stored evidence.</span>
        )}
        <span style={{ flex: 1 }} />
        <span className="meta">Hover a number to see its source</span>
      </div>
      <div className="ev-board" ref={board} onMouseLeave={() => undefined}>
        {draft}
        <svg className="ev-wire" aria-hidden="true">
          {wire ? (
            <g key={wire.key} className="ev-wire-g">
              <path className="glw" d={wire.d} />
              <path className="ln" d={wire.d} />
            </g>
          ) : null}
        </svg>
        {sourceCards}
      </div>
      {footer}
    </section>
  );
}
