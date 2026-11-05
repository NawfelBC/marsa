import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import type { Box } from '../shots';
import { launchLayout } from './layout';
import { T } from './theme';
import { launchScene, type LaunchSceneId } from './timing';

// The journey of one job: 9 steps in 3 groups. It appears large after the logo, then shrinks into a HUD at
// the top and stays. The container travels along it; steps where Marsa helps light up in the accent, the
// ones the team still does (booking, customs, delivery) stay grey, are labelled "your team" and pass quickly.

export const STEPS = [
  { label: 'RFQ', marsa: true },
  { label: 'Buy rates', marsa: true },
  { label: 'Quote', marsa: true },
  { label: 'Booking', marsa: false },
  { label: 'Documents', marsa: true },
  { label: 'Transit', marsa: true },
  { label: 'Customs', marsa: false },
  { label: 'Delivery', marsa: false },
  { label: 'Invoicing', marsa: true },
] as const;

const GROUPS = ['Win the job', 'Move the cargo', 'Clear and get paid'];

/** Where the container is (step index) from each moment on, in absolute frames. */
function keys(): Array<{ at: number; p: number }> {
  const at = (id: LaunchSceneId, s = 0) => launchScene(id).from + Math.round(s * 30);
  return [
    { at: at('rail'), p: -0.7 },
    { at: at('rfq'), p: 0 },
    { at: at('rates'), p: 1 },
    { at: at('quote'), p: 2 },
    { at: at('won', 0.6), p: 3 },
    { at: at('docs'), p: 4 },
    { at: at('watch'), p: 5 },
    // Customs and delivery go by in a second; invoicing is where the bills scene lands.
    { at: at('bills'), p: 6 },
    { at: at('bills', 0.4), p: 7 },
    { at: at('bills', 0.8), p: 8 },
  ];
}

function progress(frame: number, fps: number): number {
  const ks = keys();
  let p = ks[0]!.p;
  for (const k of ks) {
    if (frame < k.at) break;
    const t = spring({ frame: frame - k.at, fps, config: { damping: 18, stiffness: 120 } });
    p = p + (k.p - p) * t;
  }
  return p;
}

/** The rail, from the start of the rail scene to the end card (`offset`: the Sequence's start). */
export function Rail({ offset }: { offset: number }) {
  const local = useCurrentFrame();
  const frame = local + offset;
  const { fps, width, height } = useVideoConfig();
  const layout = launchLayout(width, height);
  const hud = layout.rail;
  const big: Box = layout.portrait
    ? { x: 40, y: 760, w: width - 80, h: (width - 80) * (hud.h / hud.w) }
    : { x: 160, y: 420, w: width - 320, h: (width - 320) * (hud.h / hud.w) };
  const shrink = spring({ frame: local - Math.round(1.5 * fps), fps, config: { damping: 200 } });
  const box: Box = {
    x: big.x + (hud.x - big.x) * shrink,
    y: big.y + (hud.y - big.y) * shrink,
    w: big.w + (hud.w - big.w) * shrink,
    h: big.h + (hud.h - big.h) * shrink,
  };
  const scale = box.w / hud.w;
  const endFrom = launchScene('end').from;
  const out = interpolate(frame, [endFrom - 8, endFrom], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const p = progress(frame, fps);

  const w = hud.w;
  const h = hud.h;
  const gap = 0.7;
  const pad = 56;
  const unit = (w - pad * 2) / (STEPS.length - 1 + gap * 2);
  const xOf = (i: number) => pad + (i + Math.floor(Math.max(0, Math.min(8, i)) / 3) * gap) * unit;
  // The container moves between steps, including across group gaps.
  const px = (() => {
    const i = Math.floor(p);
    const f = p - i;
    if (p < 0) return xOf(0) + p * unit;
    if (i >= 8) return xOf(8);
    return xOf(i) + (xOf(i + 1) - xOf(i)) * f;
  })();
  const lineY = h * 0.5;
  const dot = h * 0.1;
  const label = h * 0.19;

  return (
    <div
      style={{
        position: 'absolute',
        left: box.x,
        top: box.y,
        width: w,
        height: h,
        transformOrigin: '0 0',
        scale: String(scale),
        opacity: out,
        fontFamily: 'Geist',
      }}
    >
      {/* Panel behind the HUD once it is compact, so it reads over any screen. */}
      <div
        style={{
          position: 'absolute',
          inset: `-6px -14px`,
          borderRadius: 16,
          background: T.surface,
          border: `1px solid ${T.line}`,
          opacity: shrink * 0.94,
        }}
      />
      {GROUPS.map((g, gi) => {
        const appear = spring({ frame: local - 4 - gi * 6, fps, config: { damping: 200 } });
        const x0 = xOf(gi * 3);
        const x1 = xOf(gi * 3 + 2);
        const active = p >= gi * 3 - 0.5 && p < gi * 3 + 2.5;
        return (
          <div
            key={g}
            style={{
              position: 'absolute',
              left: x0 - unit * 0.3,
              width: x1 - x0 + unit * 0.6,
              top: h * 0.04,
              textAlign: 'center',
              fontSize: label * 0.95,
              fontWeight: 600,
              letterSpacing: '0.01em',
              color: active ? T.text : T.muted,
              opacity: appear,
              whiteSpace: 'nowrap',
            }}
          >
            {g}
          </div>
        );
      })}
      {/* The line, dim ahead of the container and lit behind it. */}
      <div
        style={{
          position: 'absolute',
          left: xOf(0),
          width: xOf(8) - xOf(0),
          top: lineY - 1.5,
          height: 3,
          borderRadius: 2,
          background: T.line2,
        }}
      />
      <div
        style={{
          position: 'absolute',
          left: xOf(0),
          width: Math.max(0, px - xOf(0)),
          top: lineY - 1.5,
          height: 3,
          borderRadius: 2,
          background: T.muted,
        }}
      />
      {STEPS.map((s, i) => {
        const appear = spring({ frame: local - 6 - i * 2, fps, config: { damping: 12, stiffness: 160 } });
        const reached = p >= i - 0.35;
        const here = Math.abs(p - i) < 0.35;
        const lit = reached && s.marsa;
        const pulse = here && s.marsa ? 1 + 0.12 * Math.sin(frame * 0.25) : 1;
        return (
          <div key={s.label}>
            <div
              style={{
                position: 'absolute',
                left: xOf(i) - dot,
                top: lineY - dot,
                width: dot * 2,
                height: dot * 2,
                borderRadius: '50%',
                background: lit ? T.accent : reached ? T.muted : T.bg,
                border: `2px solid ${lit ? T.accent : reached ? T.muted : T.line2}`,
                boxShadow: lit && here ? `0 0 ${dot * 2}px ${T.accent}` : 'none',
                scale: String(appear * pulse),
              }}
            />
            <div
              style={{
                position: 'absolute',
                left: xOf(i) - unit / 2,
                width: unit,
                top: lineY + dot + h * 0.06,
                textAlign: 'center',
                fontSize: label,
                fontWeight: here ? 700 : 500,
                color: lit ? T.accentText : here ? T.text : T.muted,
                opacity: appear,
                whiteSpace: 'nowrap',
              }}
            >
              {here && !s.marsa ? 'Your team' : s.label}
            </div>
          </div>
        );
      })}
      <Container x={px} y={lineY} size={h * 0.26} visible={p > -0.6} />
    </div>
  );
}

/** A shipping container in profile: the job travelling along the rail. */
function Container({ x, y, size, visible }: { x: number; y: number; size: number; visible: boolean }) {
  const w = size * 1.9;
  return (
    <svg
      width={w}
      height={size}
      viewBox="0 0 38 20"
      style={{
        position: 'absolute',
        left: x - w / 2,
        top: y - size / 2,
        opacity: visible ? 1 : 0,
        overflow: 'visible',
      }}
    >
      <rect x={1} y={1} width={36} height={18} rx={2} style={{ fill: T.accent }} />
      {[7, 13, 19, 25, 31].map((rx) => (
        <path
          key={rx}
          d={`M${rx} 4 V16`}
          style={{ stroke: T.accentTint }}
          strokeWidth={1.6}
          strokeLinecap="round"
        />
      ))}
    </svg>
  );
}
