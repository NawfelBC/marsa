'use client';

import type { TraceItem, TraceSource } from '@marsa/core/evidence-trace';
import { elapsedLabel } from '@marsa/core/live';
import { cx, usePrefersReducedMotion } from '@marsa/ui';
import { Check, Mail, Pause, Percent, Play, Receipt, Table } from 'lucide-react';

const SOURCE_ICON = { email: Mail, rate: Table, rule: Percent, charge: Receipt } as const;
import { useCallback, useEffect, useRef, useState } from 'react';

// Watch how it was done (FEATURES-WOW §2, design/screens/QuoteReplay): the draft's recorded steps played
// back on their own clock — the real offsets, only replayed — in three stages (source, rule and data,
// result). A stage without stored evidence shows a still summary; a step that did not happen is never
// shown. Space plays and pauses, ← → jump between steps, 1×/2× speed.

export interface ReplayStep {
  seq: number;
  label: string;
  stage: string;
  /** Seconds from the task's start. */
  at: number;
}

export interface ReplayOption {
  id: string;
  label: string;
  currency: string;
  lines: Array<{ label: string; amount: string }>;
  cost: string;
  margin: string;
  marginNote: string;
  total: string;
}

const STAGE_OF = (stage: string): 1 | 2 | 3 =>
  stage === 'read' || stage === 'extract' ? 1 : stage === 'compute' || stage === 'rule' ? 2 : 3;

const clock = (s: number) =>
  `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function TaskReplay({
  steps,
  total,
  sources,
  items,
  emailText,
  options,
  checks,
  sourceLinks,
  emailFrom,
}: {
  steps: ReplayStep[];
  total: number;
  sources: TraceSource[];
  items: TraceItem[];
  emailText: string | null;
  options: ReplayOption[];
  checks: string[];
  sourceLinks: Array<{ label: string; href: string | null; kind: 'email' | 'rate' | 'rule' | 'charge' }>;
  /** Who sent the request and when (the email card's header). */
  emailFrom: { name: string; at: string } | null;
}) {
  const reduced = usePrefersReducedMotion();
  const [time, setT] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState<1 | 2>(1);
  const [opt, setOpt] = useState(0);
  const played = useRef(false);
  const end = Math.max(total, steps.at(-1)?.at ?? 0, 1);

  // Reduced motion: the finished frame, still; the scrubber and keys still move through the steps.
  const [scrubbed, setScrubbed] = useState(false);
  const t = reduced && !scrubbed ? end : time;

  useEffect(() => {
    if (!playing || reduced) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = ((now - last) / 1000) * speed;
      last = now;
      setT((v) => {
        const next = Math.min(end, v + dt);
        if (next >= end) {
          played.current = true;
          setPlaying(false);
        }
        return next;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, end, reduced]);

  const jump = useCallback(
    (dir: 1 | -1) => {
      const marks = [0, ...steps.map((s) => s.at), end];
      const next = dir > 0 ? marks.find((m) => m > t + 0.01) : [...marks].reverse().find((m) => m < t - 0.01);
      setScrubbed(true);
      setT(next ?? (dir > 0 ? end : 0));
      setPlaying(false);
    },
    [steps, t, end],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, button, a')) return;
      if (e.key === ' ') {
        e.preventDefault();
        setPlaying((p) => {
          if (!p && t >= end) setT(0);
          return !p;
        });
      } else if (e.key === 'ArrowRight') jump(1);
      else if (e.key === 'ArrowLeft') jump(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [jump, t, end]);

  const shown = steps.filter((s) => s.at <= t + 0.001);
  const stageStart = (n: 1 | 2 | 3) => steps.find((s) => STAGE_OF(s.stage) === n)?.at ?? null;
  const reached = (n: 1 | 2 | 3) => {
    const at = stageStart(n);
    return at !== null && t >= at;
  };
  const done = t >= end;
  const email = sources.find((s) => s.kind === 'email');
  const rates = sources.find((s) => s.kind === 'rate');
  const calc = sources.find((s) => s.kind === 'calc');
  const phrases = email ? email.rows.map((r) => r.phrase).filter((p): p is string => !!p) : [];
  // Phrases light up one after another across stage 1, in the email's order.
  const s1 = stageStart(1) ?? 0;
  const s1End = stageStart(2) ?? end;
  const lit = phrases.filter((_, i) => t >= s1 + ((s1End - s1) * (i + 1)) / (phrases.length + 1));
  const option = options[opt] ?? null;

  const markEmail = (text: string) => {
    if (phrases.length === 0) return text;
    const parts: Array<{ s: string; on: boolean }> = [];
    let rest = text;
    for (;;) {
      let best: { i: number; p: string } | null = null;
      for (const p of phrases) {
        const i = rest.indexOf(p);
        if (i >= 0 && (best === null || i < best.i)) best = { i, p };
      }
      if (!best) break;
      if (best.i > 0) parts.push({ s: rest.slice(0, best.i), on: false });
      parts.push({ s: best.p, on: lit.includes(best.p) });
      rest = rest.slice(best.i + best.p.length);
    }
    parts.push({ s: rest, on: false });
    return parts.map((p, i) =>
      p.s && phrases.includes(p.s) ? (
        <span key={i} className={cx('rp-ph', p.on && 'on')}>
          {p.s}
        </span>
      ) : (
        <span key={i}>{p.s}</span>
      ),
    );
  };

  return (
    <section className="rp-wrap" aria-label="Replay">
      <div className="rp-stage hero-host">
        <div className="rp-cols">
          <div className={cx('rp-col', reached(1) && 'on')}>
            <div className="rp-colhead">
              <span className={cx('rp-ind', reached(2) ? 'done' : reached(1) && 'now')}>
                {reached(2) ? <Check size={12} strokeWidth={2.4} /> : null}
              </span>
              <b>Read the request</b>
              <span className="mono">{clock(stageStart(1) ?? 0)}</span>
            </div>
            {emailText && email ? (
              <div className="rp-mail">
                {emailFrom ? (
                  <div className="rp-mail-h">
                    <span className="rp-av" aria-hidden="true">
                      {emailFrom.name
                        .split(/\s+/)
                        .map((w) => w[0])
                        .join('')
                        .slice(0, 2)
                        .toUpperCase()}
                    </span>
                    <b>{emailFrom.name}</b>
                    <span className="mono meta">{emailFrom.at}</span>
                  </div>
                ) : null}
                <p>{markEmail(emailText)}</p>
              </div>
            ) : (
              <p className="meta rp-still">
                The request was read; its phrases were not stored with this draft.
              </p>
            )}
            <ul className="rp-fields">
              {shown
                .filter((s) => STAGE_OF(s.stage) === 1)
                .map((s) => (
                  <li key={s.seq} className="fade-up">
                    {s.label}
                  </li>
                ))}
            </ul>
          </div>
          <div className={cx('rp-col', reached(2) && 'on')}>
            <div className="rp-colhead">
              <span className={cx('rp-ind', reached(3) ? 'done' : reached(2) && 'now')}>
                {reached(3) ? <Check size={12} strokeWidth={2.4} /> : null}
              </span>
              <b>Find the rate</b>
              <span className="mono">{stageStart(2) !== null ? clock(stageStart(2)!) : '—'}</span>
            </div>
            {rates ? (
              <div className="rp-sheet">
                <div className="rp-sheet-h">{rates.label}</div>
                {rates.rows.map((r) => (
                  <div
                    key={r.id}
                    className={cx('rp-rate', reached(2) && items.some((i) => i.rowId === r.id) && 'on')}
                  >
                    <span>{r.text}</span>
                    <span className="num">{r.value}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="meta rp-still">No rate-sheet row was stored with this draft.</p>
            )}
            {calc && reached(2) ? (
              <div className="rp-calc fade-up">
                <span className="meta">Chargeable weight · computed by Marsa</span>
                {calc.rows.map((r) => (
                  <div key={r.id} className="rp-cl">
                    <span className="mono">{r.text}</span>
                    <span className="num">{r.value}</span>
                  </div>
                ))}
              </div>
            ) : null}
            <ul className="rp-fields">
              {shown
                .filter((s) => STAGE_OF(s.stage) === 2)
                .map((s) => (
                  <li key={s.seq} className="fade-up">
                    {s.label}
                  </li>
                ))}
            </ul>
          </div>
          <div className={cx('rp-col', reached(3) && 'on')}>
            <div className="rp-colhead">
              <span className={cx('rp-ind', done ? 'done' : reached(3) && 'now')}>
                {done ? <Check size={12} strokeWidth={2.4} /> : null}
              </span>
              <b>Build the price</b>
              <span className="mono">{stageStart(3) !== null ? clock(stageStart(3)!) : '—'}</span>
            </div>
            {options.length > 1 ? (
              <div className="seg" role="group" aria-label="Option">
                {options.map((o, i) => (
                  <button
                    key={o.id}
                    type="button"
                    className={i === opt ? 'on' : undefined}
                    aria-pressed={i === opt}
                    onClick={() => setOpt(i)}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            ) : null}
            {option && reached(3) ? (
              <div className="rp-price">
                {option.lines.map((l) => (
                  <div key={l.label} className="rp-pl fade-up">
                    <span>{l.label}</span>
                    <span className="num">{l.amount}</span>
                  </div>
                ))}
                <div className="rp-pl sub">
                  <b>Cost</b>
                  <span className="num">{option.cost}</span>
                </div>
                <div className="rp-pl sub">
                  <b>Margin</b>
                  <span className="num">{option.margin}</span>
                  <span className="meta">{option.marginNote}</span>
                </div>
                <div className="rp-total">
                  <b>Price to customer</b>
                  <span className="num">{option.total}</span>
                </div>
              </div>
            ) : (
              <p className="meta rp-still">
                {option ? 'Waiting for the rate…' : 'No priced option was stored with this draft.'}
              </p>
            )}
            <ul className="rp-checks">
              {checks.map((c, i) =>
                reached(3) &&
                t >=
                  (stageStart(3) ?? end) +
                    ((end - (stageStart(3) ?? end)) * (i + 1)) / (checks.length + 1) ? (
                  <li key={c} className="fade-up">
                    <Check size={13} strokeWidth={2.2} aria-hidden="true" />
                    {c}
                  </li>
                ) : null,
              )}
            </ul>
            {done ? (
              <div className="rp-ready fade-up" role="status">
                <span className="live-pulse c-ok" aria-hidden="true" />
                Draft ready · {elapsedLabel(Math.round(total))}
              </div>
            ) : null}
          </div>
        </div>
      </div>
      <div className="rp-player">
        <button
          type="button"
          className="rp-play"
          onClick={() => {
            if (!playing && t >= end) setT(0);
            setPlaying((p) => !p);
          }}
          aria-label={playing ? 'Pause' : 'Play'}
        >
          {playing ? (
            <Pause size={16} strokeWidth={2} aria-hidden />
          ) : (
            <Play size={16} strokeWidth={2} aria-hidden />
          )}
        </button>
        <div className="rp-pmain">
          <div className="rp-prow">
            <span className="mono rp-clock">
              {clock(t)} <span className="meta">/ {clock(end)}</span>
            </span>
            <span className="rp-cap" aria-live="polite">
              {done
                ? `Draft ready · ${elapsedLabel(Math.round(total))}`
                : (shown.at(-1)?.label ?? 'Ready to play')}
            </span>
            <div className="seg" role="group" aria-label="Speed">
              {([1, 2] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  className={v === speed ? 'on' : undefined}
                  aria-pressed={v === speed}
                  onClick={() => setSpeed(v)}
                >
                  {v}×
                </button>
              ))}
            </div>
          </div>
          <div className="rp-scrub">
            <input
              type="range"
              min={0}
              max={end}
              step={0.1}
              value={t}
              aria-label="Position in the replay"
              onChange={(e) => {
                setScrubbed(true);
                setT(Number(e.target.value));
                setPlaying(false);
              }}
            />
            <div className="rp-marks" aria-hidden="true">
              {steps.map((s) => (
                <i
                  key={s.seq}
                  style={{ left: `${(s.at / end) * 100}%` }}
                  className={s.at <= t ? 'on' : undefined}
                />
              ))}
            </div>
          </div>
          <div className="rp-ticks" aria-hidden="true">
            {[
              0,
              ...([1, 2, 3] as const)
                .map((n) => stageStart(n))
                .filter((v): v is number => v !== null && v > 0),
              end,
            ]
              .filter((v, i, a) => a.indexOf(v) === i)
              .map((v) => (
                <span key={v} style={{ left: `${(v / end) * 100}%` }}>
                  {clock(v)}
                </span>
              ))}
          </div>
        </div>
      </div>
      <footer className="rp-foot">
        <b>Every number came from your data</b>
        <ul>
          {sourceLinks.map((l) => {
            const Icon = SOURCE_ICON[l.kind];
            const inner = (
              <>
                <Icon size={13} strokeWidth={1.8} aria-hidden />
                {l.label}
              </>
            );
            return <li key={l.label}>{l.href ? <a href={l.href}>{inner}</a> : <span>{inner}</span>}</li>;
          })}
        </ul>
        <span className="meta rp-note">Prices are calculated by code, never by the AI.</span>
      </footer>
    </section>
  );
}
