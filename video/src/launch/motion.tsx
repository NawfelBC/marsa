import { CameraMotionBlur } from '@remotion/motion-blur';
import type { CSSProperties, ReactNode } from 'react';
import { AbsoluteFill, Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { ShotView, type CameraKey, type Projector } from '../camera';
import { Scene } from '../scene';
import { phoneShot, shot as findShot, type Box } from '../shots';
import { T } from './theme';

// Motion building blocks shared by the launch scenes. Everything is driven by the frame (no CSS
// transitions); springs for anything that arrives, eased curves for camera moves.

export const SPRING = { damping: 14, stiffness: 160, mass: 0.7 };
export const SOFT = { damping: 200 };

export const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
export const easeOut = Easing.bezier(0.16, 1, 0.3, 1);
export const easeInOut = Easing.bezier(0.65, 0, 0.35, 1);

/** A spring that starts at scene frame `at`. */
export function useSpringAt(at: number, config: Parameters<typeof spring>[0]['config'] = SPRING): number {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({ frame: frame - at, fps, config });
}

/** How long scenes overlap at a cut, for the outgoing scene's exit. */
export const OVERLAP = 8;

export type Transition = 'cut' | 'whip' | 'zoom' | 'fade';

/**
 * A launch scene: the scene context camera.tsx and overlays.tsx read, an entrance (`enter`) over the scene
 * before, and an exit (`exit`) during the OVERLAP frames after its own end.
 */
export function Shell({
  duration,
  portrait,
  enter = 'cut',
  exit = 'cut',
  children,
  background = T.bg,
}: {
  duration: number;
  portrait: boolean;
  enter?: Transition;
  exit?: Transition;
  children: ReactNode;
  background?: string;
}) {
  const frame = useCurrentFrame();
  const { width } = useVideoConfig();
  const tIn = interpolate(frame, [0, OVERLAP], [0, 1], { ...clamp, easing: easeOut });
  const tOut = interpolate(frame, [duration, duration + OVERLAP], [0, 1], {
    ...clamp,
    easing: Easing.in(Easing.cubic),
  });
  const style: CSSProperties = {};
  let blur = 0;
  if (enter === 'whip' && tIn < 1) {
    style.translate = `${(1 - tIn) * width * 0.6}px 0`;
    blur = (1 - tIn) * 24;
  }
  if (enter === 'zoom' && tIn < 1) {
    style.scale = String(0.7 + 0.3 * tIn);
    style.opacity = tIn;
  }
  if (enter === 'fade') style.opacity = tIn;
  if (exit === 'whip' && tOut > 0) {
    style.translate = `${-tOut * width * 0.5}px 0`;
    blur = tOut * 24;
  }
  if (exit === 'zoom' && tOut > 0) {
    style.scale = String(1 + 1.6 * tOut);
    style.opacity = 1 - tOut;
  }
  if (blur > 0.5) style.filter = `blur(${blur.toFixed(1)}px)`;
  return (
    <Scene duration={duration} format={portrait ? 'portrait' : 'landscape'} fadeIn={0}>
      <AbsoluteFill style={{ background, overflow: 'hidden', ...style }}>{children}</AbsoluteFill>
    </Scene>
  );
}

/**
 * A real Marsa screen, seen in 3D: it swings in from `from` (a perspective tilt that settles flat), and a
 * camera inside it eases between `keys` (camera.tsx). `tilt` is where it settles (deg), for a held angle.
 */
export function Screen({
  name,
  box,
  keys,
  from = 0,
  swing = { x: 14, y: -22 },
  tilt = { x: 0, y: 0 },
  overlay,
  inner,
  drift = 0.03,
  capture = 'desktop',
}: {
  name: string;
  /** Which capture: the desktop one framed for each format (default), or the 390 px phone layout. */
  capture?: 'desktop' | 'phone';
  box: Box;
  keys: CameraKey[];
  from?: number;
  swing?: { x: number; y: number };
  tilt?: { x: number; y: number };
  overlay?: (project: Projector) => ReactNode;
  inner?: ReactNode;
  drift?: number;
}) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = capture === 'phone' ? phoneShot(name) : findShot('landscape', name);
  const t = spring({ frame: frame - from, fps, config: { damping: 18, stiffness: 90, mass: 0.9 } });
  if (frame < from) return null;
  return (
    <div
      style={{
        position: 'absolute',
        left: box.x,
        top: box.y,
        width: box.w,
        height: box.h,
        perspective: 1800,
      }}
    >
      <div
        style={{
          position: 'absolute',
          inset: 0,
          transformStyle: 'preserve-3d',
          transform: `translateZ(${(1 - t) * -400}px) rotateX(${tilt.x + (1 - t) * swing.x}deg) rotateY(${tilt.y + (1 - t) * swing.y}deg)`,
          opacity: Math.min(1, t * 2),
          borderRadius: 28,
          boxShadow: '0 40px 120px -30px rgba(0,0,0,.9)',
        }}
      >
        <ShotView
          shot={s}
          keys={keys}
          frame={{ x: 0, y: 0, w: box.w, h: box.h }}
          overlay={overlay}
          inner={inner}
          drift={drift}
        />
      </div>
    </div>
  );
}

/** Pops in at `at` with a spring (scale and rise), optionally out at `until`. */
export function Pop({
  at,
  until,
  children,
  style,
  from = 0.6,
}: {
  at: number;
  until?: number;
  children: ReactNode;
  style?: CSSProperties;
  from?: number;
}) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = spring({ frame: frame - at, fps, config: SPRING });
  const out = until === undefined ? 0 : interpolate(frame, [until, until + 6], [0, 1], clamp);
  if (frame < at || out >= 1) return null;
  return (
    <div
      style={{
        position: 'absolute',
        scale: String(from + (1 - from) * t),
        translate: `0 ${(1 - t) * 18}px`,
        opacity: Math.min(1, t * 2) * (1 - out),
        ...style,
      }}
    >
      {children}
    </div>
  );
}

/**
 * Something that flies from `a` to `b` between `at` and `at + len` (positions are its centre, in output
 * pixels), shrinking into its target, with camera motion blur while it is fast.
 */
export function Fly({
  at,
  len = 14,
  a,
  b,
  arc = -120,
  endScale = 0.2,
  children,
}: {
  at: number;
  len?: number;
  a: [number, number];
  b: [number, number];
  arc?: number;
  endScale?: number;
  children: ReactNode;
}) {
  const frame = useCurrentFrame();
  if (frame < at - 1 || frame > at + len) return null;
  return (
    <AbsoluteFill>
      <CameraMotionBlur samples={6} shutterAngle={200}>
        <FlyBody at={at} len={len} a={a} b={b} arc={arc} endScale={endScale}>
          {children}
        </FlyBody>
      </CameraMotionBlur>
    </AbsoluteFill>
  );
}

function FlyBody({
  at,
  len,
  a,
  b,
  arc,
  endScale,
  children,
}: {
  at: number;
  len: number;
  a: [number, number];
  b: [number, number];
  arc: number;
  endScale: number;
  children: ReactNode;
}) {
  const frame = useCurrentFrame();
  const t = interpolate(frame, [at, at + len], [0, 1], { ...clamp, easing: Easing.in(Easing.quad) });
  const x = a[0] + (b[0] - a[0]) * t;
  const y = a[1] + (b[1] - a[1]) * t + arc * Math.sin(Math.PI * t);
  return (
    <div
      style={{
        position: 'absolute',
        left: x,
        top: y,
        translate: '-50% -50%',
        scale: String(1 + (endScale - 1) * t),
        rotate: `${(1 - t) * -6}deg`,
        opacity: t > 0.92 ? (1 - t) / 0.08 : 1,
      }}
    >
      {children}
    </div>
  );
}

/** A shake that grows with `amount` (0…1), for the flood. */
export function Shake({ amount, children }: { amount: number; children: ReactNode }) {
  const frame = useCurrentFrame();
  const x = (Math.sin(frame * 1.7) + Math.sin(frame * 2.9) * 0.6) * 7 * amount;
  const y = (Math.cos(frame * 2.3) + Math.sin(frame * 1.1) * 0.5) * 5 * amount;
  const r = Math.sin(frame * 1.3) * 0.5 * amount;
  return <AbsoluteFill style={{ translate: `${x}px ${y}px`, rotate: `${r}deg` }}>{children}</AbsoluteFill>;
}

/** A number counting up to `to` between `at` and `at + len`, formatted like the app (`AED 5,816`). */
export function Count({
  to,
  at,
  len = 20,
  prefix = '',
}: {
  to: number;
  at: number;
  len?: number;
  prefix?: string;
}) {
  const frame = useCurrentFrame();
  const v = Math.round(to * interpolate(frame, [at, at + len], [0, 1], { ...clamp, easing: easeOut }));
  return (
    <>
      {prefix}
      {v.toLocaleString('en-US')}
    </>
  );
}
