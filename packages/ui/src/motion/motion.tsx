'use client';

import { formatMoney, formatNumber } from '@marsa/core/format';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { cx, type Tone } from '../cx';
import { createPacer, type Pacer, type PacerOptions } from './pacer';

export { createPacer, type Pacer, type PacerOptions } from './pacer';

// The motion kit (FEATURES-WOW §0.3). Motion only moves transform and opacity; every piece shows its
// final state at once under prefers-reduced-motion (the CSS kills the animations; CountUp skips its
// frames). Nothing here invents a value: each component animates towards the number it is given.

/** Whether the visitor asked for reduced motion (false on the server and before hydration). */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!query) return;
    setReduced(query.matches);
    const change = () => setReduced(query.matches);
    query.addEventListener('change', change);
    return () => query.removeEventListener('change', change);
  }, []);
  return reduced;
}

/** A dot with an expanding ring: something is working right now. */
export function LivePulse({
  tone = 'ok',
  label,
  className,
}: {
  tone?: Tone;
  label?: string;
  className?: string;
}) {
  return (
    <span
      className={cx('live-pulse', `c-${tone}`, className)}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    />
  );
}

/** The active step's text with a light sweeping across it. */
export function Shimmer({ active = true, children }: { active?: boolean; children: ReactNode }) {
  return <span className={cx('shimmer', active && 'on')}>{children}</span>;
}

export type CountFormat =
  | { kind: 'number' }
  | { kind: 'money'; currency: string }
  /** Money without its currency code ("5,410"), for a big figure with the code set apart. */
  | { kind: 'amount'; currency: string }
  | { kind: 'custom'; format: (n: number) => string };

function formatted(value: number, format: CountFormat): string {
  if (format.kind === 'money') return formatMoney(Math.round(value), format.currency);
  if (format.kind === 'amount')
    return formatMoney(Math.round(value), format.currency).replace(`${format.currency} `, '');
  if (format.kind === 'custom') return format.format(value);
  return formatNumber(Math.round(value));
}

/**
 * A number that counts from where it was to its new value (requestAnimationFrame, ease-out). The final
 * value is laid out underneath from the first render, so the width never jumps (no layout shift).
 */
export function CountUp({
  value,
  format = { kind: 'number' },
  from,
  durationMs = 900,
  className,
}: {
  value: number;
  format?: CountFormat;
  /** Start from this on first render (else the first render shows the value). */
  from?: number;
  durationMs?: number;
  className?: string;
}) {
  const reduced = usePrefersReducedMotion();
  const [shown, setShown] = useState(from ?? value);
  const current = useRef(from ?? value);
  useEffect(() => {
    if (reduced || typeof requestAnimationFrame === 'undefined') {
      current.current = value;
      setShown(value);
      return;
    }
    const start = current.current;
    if (start === value) return;
    const began = performance.now();
    let frame = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - began) / durationMs);
      const eased = 1 - (1 - p) ** 3;
      const next = start + (value - start) * eased;
      current.current = next;
      setShown(next);
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, reduced, durationMs]);
  const final = formatted(value, format);
  return (
    <span className={cx('count-up num', className)}>
      <span className="count-up-final" aria-hidden="true">
        {final}
      </span>
      <span className="count-up-now" aria-hidden="true">
        {formatted(shown, format)}
      </span>
      <span className="sr-only">{final}</span>
    </span>
  );
}

/** Children fading up one after another (the stagger is a CSS delay per item). */
export function RevealList({
  children,
  staggerMs = 60,
  as: Tag = 'ul',
  className,
}: {
  children: ReactNode[];
  staggerMs?: number;
  as?: 'ul' | 'ol' | 'div';
  className?: string;
}) {
  const Item = Tag === 'div' ? 'div' : 'li';
  return (
    <Tag className={cx('reveal-list', className)}>
      {children.map((child, i) => (
        <Item
          key={i}
          className="reveal-item"
          style={{ '--reveal-delay': `${i * staggerMs}ms` } as CSSProperties}
        >
          {child}
        </Item>
      ))}
    </Tag>
  );
}

/** A bar growing to `value` (0–1) by scaling, never by changing its width. */
export function GrowBar({
  value,
  tone = 'accent',
  label,
  className,
}: {
  value: number;
  tone?: Tone;
  label?: string;
  className?: string;
}) {
  const v = Math.max(0, Math.min(1, value));
  return (
    <span
      className={cx('grow-bar', className)}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <b className={`c-${tone}`} style={{ transform: `scaleX(${v})` }} />
    </span>
  );
}

export interface RingSegment {
  value: number;
  /** A colour token name without the dashes, e.g. "accent", "info", "ok". */
  tone: string;
  label: string;
}

/** A ring chart drawn with stroke-dasharray; segments fade in one after another. */
export function RingChart({
  segments,
  size = 148,
  stroke = 18,
  children,
  label,
}: {
  segments: RingSegment[];
  size?: number;
  stroke?: number;
  children?: ReactNode;
  label: string;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const total = segments.reduce((a, s) => a + s.value, 0);
  let offset = 0;
  return (
    <div className="ring-chart" style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" className="ring-track" strokeWidth={stroke} />
        {total > 0
          ? segments.map((s, i) => {
              const len = (s.value / total) * c;
              const el = (
                <circle
                  key={s.label}
                  cx={size / 2}
                  cy={size / 2}
                  r={r}
                  fill="none"
                  strokeWidth={stroke}
                  className="ring-seg"
                  style={
                    {
                      stroke: `var(--${s.tone})`,
                      strokeDasharray: `${Math.max(0, len - 1.5)} ${c}`,
                      strokeDashoffset: -offset,
                      '--reveal-delay': `${i * 90}ms`,
                    } as CSSProperties
                  }
                  transform={`rotate(-90 ${size / 2} ${size / 2})`}
                />
              );
              offset += len;
              return el;
            })
          : null}
      </svg>
      {children ? <div className="ring-center">{children}</div> : null}
    </div>
  );
}

/** A slow marquee of items (duplicated once to loop); pauses on hover; a plain list under reduced motion. */
export function Ticker({
  children,
  label,
  seconds = 60,
}: {
  children: ReactNode[];
  label: string;
  seconds?: number;
}) {
  return (
    <div className="ticker" role="region" aria-label={label}>
      <div className="ticker-track" style={{ '--ticker-s': `${seconds}s` } as CSSProperties}>
        <ul className="ticker-items">
          {children.map((c, i) => (
            <li key={i}>{c}</li>
          ))}
        </ul>
        <ul className="ticker-items ticker-copy" aria-hidden="true">
          {children.map((c, i) => (
            <li key={i}>{c}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** The faint grid and warm glow behind Live, Results and the map's header (FEATURES-WOW §0.4). */
export function HeroBackdrop() {
  return (
    <>
      <div className="grid-layer" aria-hidden="true" />
      <div className="glow" aria-hidden="true" />
    </>
  );
}

/** A pacer for one component's lifetime (see `createPacer`); `push` is stable across renders. */
export function usePacer<T>(options: Omit<PacerOptions<T>, 'timers'>): Pick<Pacer<T>, 'push'> {
  const latest = useRef(options);
  latest.current = options;
  const pacer = useRef<Pacer<T> | null>(null);
  const early = useRef<Array<[string, T]>>([]);
  useEffect(() => {
    // Created on mount (and again after a StrictMode remount), so a stopped pacer is never reused.
    const p = createPacer<T>({ ...latest.current, onShow: (c, item) => latest.current.onShow(c, item) });
    pacer.current = p;
    for (const [c, item] of early.current.splice(0)) p.push(c, item);
    return () => {
      p.stop();
      pacer.current = null;
    };
  }, []);
  const api = useRef<Pick<Pacer<T>, 'push'>>({
    push: (c, item) => (pacer.current ? pacer.current.push(c, item) : early.current.push([c, item])),
  });
  return api.current;
}
