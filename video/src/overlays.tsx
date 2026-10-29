import { Easing, interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import type { Box } from './shots';
import type { Projector } from './camera';
import { chipBottom, LOWER_THIRD } from './layout';
import { useScene } from './scene';

const ease = Easing.inOut(Easing.cubic);
const fade = (frame: number, from: number, len = 8) =>
  interpolate(frame, [from, from + len], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: ease,
  });

type Tone = 'accent' | 'crit' | 'ok';
const ringColour: Record<Tone, string> = { accent: '242,107,58', crit: '244,131,138', ok: '107,209,150' };

/** A soft ring around the element that matters, faded in at `from` (scene frame). */
export function Ring({
  project,
  b,
  from,
  until,
  tone = 'accent',
  pad = 8,
  radius = 12,
}: {
  project: Projector;
  b: Box;
  from: number;
  until?: number;
  tone?: Tone;
  pad?: number;
  radius?: number;
}) {
  const frame = useCurrentFrame();
  const opacity = fade(frame, from, 10) * (until === undefined ? 1 : 1 - fade(frame, until, 8));
  if (opacity <= 0) return null;
  const r = project(b);
  const p = pad * Math.min(project.scale, 2);
  const c = ringColour[tone];
  return (
    <div
      style={{
        position: 'absolute',
        left: r.x - p,
        top: r.y - p,
        width: r.w + p * 2,
        height: r.h + p * 2,
        borderRadius: radius * Math.min(project.scale, 2),
        border: `3px solid rgba(${c},0.95)`,
        boxShadow: `0 0 0 6px rgba(${c},0.18), 0 0 36px rgba(${c},0.35)`,
        opacity,
        transform: `scale(${1.04 - 0.04 * opacity})`,
      }}
    />
  );
}

/** Dims everything but `b`, so a zoomed screen still reads at phone size. */
export function Spotlight({
  project,
  b,
  from,
  until,
  pad = 10,
}: {
  project: Projector;
  b: Box;
  from: number;
  until?: number;
  pad?: number;
}) {
  const frame = useCurrentFrame();
  const opacity = 0.55 * fade(frame, from, 12) * (until === undefined ? 1 : 1 - fade(frame, until, 8));
  if (opacity <= 0) return null;
  const r = project(b);
  const p = pad * Math.min(project.scale, 2);
  return (
    <div
      style={{
        position: 'absolute',
        left: r.x - p,
        top: r.y - p,
        width: r.w + p * 2,
        height: r.h + p * 2,
        borderRadius: 14,
        boxShadow: `0 0 0 4000px rgba(10,11,13,${opacity})`,
      }}
    />
  );
}

/** A pointer that glides to the centre of `b` and clicks at `clickAt`. Only used where a click happens. */
export function Cursor({
  project,
  b,
  from,
  clickAt,
}: {
  project: Projector;
  b: Box;
  from: number;
  clickAt: number;
}) {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  if (frame < from) return null;
  const r = project(b);
  const tx = r.x + r.w * 0.55;
  const ty = r.y + r.h * 0.6;
  const t = ease(Math.min(1, (frame - from) / Math.max(1, clickAt - from - 4)));
  const sx = width * 0.72;
  const sy = height * 0.92;
  const x = sx + (tx - sx) * t;
  const y = sy + (ty - sy) * t;
  const press = interpolate(frame, [clickAt - 2, clickAt, clickAt + 4], [1, 0.82, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const ripple = interpolate(frame, [clickAt, clickAt + 14], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const size = Math.round(height / 22);
  return (
    <>
      {frame >= clickAt && ripple < 1 ? (
        <div
          style={{
            position: 'absolute',
            left: tx - size * 1.2 * ripple,
            top: ty - size * 1.2 * ripple,
            width: size * 2.4 * ripple,
            height: size * 2.4 * ripple,
            borderRadius: '50%',
            border: '3px solid rgba(243,242,239,0.8)',
            opacity: 1 - ripple,
          }}
        />
      ) : null}
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        style={{
          position: 'absolute',
          left: x - size * 0.18,
          top: y - size * 0.1,
          transform: `scale(${press})`,
          transformOrigin: '18% 10%',
          filter: 'drop-shadow(0 4px 10px rgba(0,0,0,.55))',
        }}
      >
        <path
          d="M4 2.5 19.5 13l-7 1.4 4 7.2-2.9 1.6-4-7.3L4 20.8Z"
          fill="#F3F2EF"
          stroke="#16171A"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
      </svg>
    </>
  );
}

/** The scene's line of text, in the app's font, on a kit surface. Max 7 words. */
export function Caption({
  text,
  role,
  from = 6,
  position = 'bottom',
}: {
  text: string;
  /** The crew member's job title, as a chip stacked just above the caption (whatever its height). */
  role?: string;
  from?: number;
  position?: 'bottom' | 'top';
}) {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const { duration } = useScene();
  const portrait = height > width;
  const inT = fade(frame, from, 10);
  const outT = 1 - fade(frame, duration - 8, 8);
  const opacity = Math.min(inT, outT);
  const fontSize = portrait ? 54 : 46;
  const offset =
    position === 'bottom' ? LOWER_THIRD[portrait ? 'portrait' : 'landscape'].captionBottom : height * 0.06;
  return (
    <div
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        [position]: offset,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: LOWER_THIRD[portrait ? 'portrait' : 'landscape'].gap,
        opacity,
        transform: `translateY(${(1 - inT) * 14}px)`,
      }}
    >
      {role ? <Chip role={role} portrait={portrait} /> : null}
      <div
        style={{
          maxWidth: portrait ? width - 120 : width * 0.7,
          padding: portrait ? '24px 40px' : '20px 38px',
          borderRadius: portrait ? 36 : 999,
          background: 'var(--surface)',
          border: '1px solid var(--line-2)',
          boxShadow: '0 18px 50px -12px rgba(0,0,0,.7)',
          color: 'var(--text)',
          fontFamily: 'Geist',
          fontWeight: 600,
          fontSize,
          letterSpacing: '-0.02em',
          lineHeight: 1.18,
          textAlign: 'center',
        }}
      >
        {text}
      </div>
    </div>
  );
}

function Chip({ role, portrait }: { role: string; portrait: boolean }) {
  const scale = portrait ? 2.6 : 2.2;
  return (
    <span
      className="badge b-accent"
      style={{
        fontSize: 12 * scale,
        padding: `${4 * scale}px ${12 * scale}px`,
        gap: 6 * scale,
        boxShadow: '0 12px 40px -10px rgba(0,0,0,.8)',
        height: 'auto',
        borderRadius: 4 * scale,
      }}
    >
      <i className="badge-dot" style={{ width: 6 * scale, height: 6 * scale }} />
      {role}
    </span>
  );
}

/**
 * The job title alone, centred just above a one-line caption: for the montage, where the title changes
 * every beat under the same caption. Elsewhere, pass `role` to Caption.
 */
export function RoleChip({ role, from = 4 }: { role: string; from?: number }) {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const portrait = height > width;
  const opacity = fade(frame, from, 8);
  return (
    <div
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: chipBottom(portrait),
        display: 'flex',
        justifyContent: 'center',
        opacity,
        transform: `translateY(${(1 - opacity) * 10}px)`,
      }}
    >
      <Chip role={role} portrait={portrait} />
    </div>
  );
}

/** A short fact pinned near an element, in the kit's chip style (e.g. "Drafted in 41 s"). */
export function FactChip({
  project,
  b,
  text,
  from,
  side = 'right',
}: {
  project: Projector;
  b: Box;
  text: string;
  from: number;
  side?: 'right' | 'above' | 'below';
}) {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const k = height > width ? 1.35 : 1;
  const opacity = fade(frame, from, 10);
  if (opacity <= 0) return null;
  const r = project(b);
  const left = side === 'right' ? r.x + r.w + 18 : r.x;
  const top = side === 'right' ? r.y + r.h / 2 - 28 * k : side === 'below' ? r.y + r.h + 16 : r.y - 74 * k;
  return (
    <div
      style={{
        position: 'absolute',
        left,
        top,
        opacity,
        transform: `scale(${0.94 + 0.06 * opacity})`,
        transformOrigin: 'left center',
      }}
    >
      <span
        className="badge b-accent"
        style={{
          fontSize: 26 * k,
          padding: `${10 * k}px ${22 * k}px`,
          gap: 12 * k,
          height: 'auto',
          borderRadius: 4 * k,
          boxShadow: '0 12px 40px -10px rgba(0,0,0,.8)',
        }}
      >
        <i className="badge-dot" style={{ width: 12 * k, height: 12 * k }} />
        {text}
      </span>
    </div>
  );
}
