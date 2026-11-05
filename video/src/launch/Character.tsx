import type { ReactNode } from 'react';
import { spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { C, fill, stroke, T } from './theme';

// "Your pricing desk": an original flat-vector office worker drawn in code. A pose is a handful of
// numbers (head, brows, eyes, mouth, where each elbow and hand is), and moving between poses is a spring
// on those numbers, so any pose can flow into any other. Each pose also has a small idle motion (typing, glancing between phone and screen, breathing) so holds stay alive.

export type PoseName = 'calm' | 'sip' | 'type' | 'headInHands' | 'stressed' | 'relieved' | 'approve';

type Pt = [number, number];

interface Pose {
  /** Torso rotation around the hips (deg) and how far it sinks into the chair (px). */
  lean: number;
  sink: number;
  /** 0 relaxed … 1 shoulders up by the ears. */
  hunch: number;
  headX: number;
  headY: number;
  tilt: number;
  /** Where the face points: −1 the phone (left) … 1 the monitor (right). */
  yaw: number;
  /** Gaze: −1 up … 1 down. */
  look: number;
  eyeOpen: number;
  eyeSize: number;
  /** Brow angle (deg): positive raises the inner ends (worried), negative lowers them (focused). */
  brow: number;
  browY: number;
  /** −1 frown … 1 smile. */
  mouth: number;
  mouthW: number;
  lHand: Pt;
  rHand: Pt;
  /** Authored, not solved: in a front view a forearm held up points at the camera and looks shorter. */
  lElbow: Pt;
  rElbow: Pt;
  sweat: number;
  // Switched half-way through a transition.
  hold: 'cup' | 'phone' | 'none';
  closed: 'happy' | 'squeeze';
  armsBehind: boolean;
}

const BASE: Pose = {
  lean: 0,
  sink: 0,
  hunch: 0,
  headX: 0,
  headY: 0,
  tilt: 0,
  yaw: 0.25,
  look: 0,
  eyeOpen: 1,
  eyeSize: 1,
  brow: 3,
  browY: 0,
  mouth: 0.4,
  mouthW: 1,
  lHand: [258, 428],
  rHand: [352, 428],
  sweat: 0,
  hold: 'none',
  closed: 'happy',
  armsBehind: false,
  lElbow: [230, 408],
  rElbow: [390, 408],
};

const POSES: Record<PoseName, Pose> = {
  calm: {
    ...BASE,
    tilt: 2,
    mouth: 0.5,
    lHand: [262, 372],
    lElbow: [228, 412],
    rHand: [350, 428],
    hold: 'cup',
  },
  sip: {
    ...BASE,
    tilt: -6,
    headY: -3,
    eyeOpen: 0,
    mouth: 0.3,
    lHand: [286, 282],
    lElbow: [232, 398],
    rHand: [350, 428],
    hold: 'cup',
  },
  type: {
    ...BASE,
    sink: 6,
    hunch: 0.2,
    headY: 8,
    yaw: 0.75,
    look: 0.25,
    eyeOpen: 0.85,
    brow: -9,
    browY: 2,
    mouth: -0.1,
    lHand: [282, 428],
    rHand: [352, 428],
    lElbow: [224, 398],
    rElbow: [396, 398],
  },
  headInHands: {
    ...BASE,
    sink: 10,
    hunch: 0.6,
    headY: 26,
    tilt: 6,
    yaw: 0,
    look: 1,
    eyeOpen: 0,
    closed: 'squeeze',
    brow: 16,
    browY: -2,
    mouth: -0.7,
    lHand: [262, 268],
    rHand: [358, 268],
    lElbow: [208, 412],
    rElbow: [412, 412],
  },
  stressed: {
    ...BASE,
    sink: 2,
    hunch: 0.5,
    yaw: 0,
    eyeSize: 1.28,
    brow: 14,
    browY: -6,
    mouth: -0.6,
    mouthW: 0.8,
    lHand: [214, 300],
    rHand: [432, 428],
    lElbow: [206, 384],
    rElbow: [410, 392],
    hold: 'phone',
    sweat: 1,
  },
  relieved: {
    ...BASE,
    lean: -2,
    sink: -2,
    headY: -6,
    tilt: -7,
    yaw: 0,
    eyeOpen: 0,
    brow: 6,
    browY: -2,
    mouth: 0.95,
    mouthW: 1.2,
    lHand: [266, 198],
    rHand: [354, 198],
    lElbow: [192, 232],
    rElbow: [428, 232],
    armsBehind: true,
  },
  approve: { ...BASE, yaw: 0.6, mouth: 0.6, lHand: [262, 428], rHand: [432, 428], rElbow: [408, 398] },
};

const NUMERIC = [
  'lean',
  'sink',
  'hunch',
  'headX',
  'headY',
  'tilt',
  'yaw',
  'look',
  'eyeOpen',
  'eyeSize',
  'brow',
  'browY',
  'mouth',
  'mouthW',
  'sweat',
] as const;

function blend(a: Pose, b: Pose, t: number): Pose {
  const out = { ...(t < 0.5 ? a : b) };
  for (const k of NUMERIC) out[k] = a[k] + (b[k] - a[k]) * t;
  out.lHand = [a.lHand[0] + (b.lHand[0] - a.lHand[0]) * t, a.lHand[1] + (b.lHand[1] - a.lHand[1]) * t];
  out.rHand = [a.rHand[0] + (b.rHand[0] - a.rHand[0]) * t, a.rHand[1] + (b.rHand[1] - a.rHand[1]) * t];
  out.lElbow = [a.lElbow[0] + (b.lElbow[0] - a.lElbow[0]) * t, a.lElbow[1] + (b.lElbow[1] - a.lElbow[1]) * t];
  out.rElbow = [a.rElbow[0] + (b.rElbow[0] - a.rElbow[0]) * t, a.rElbow[1] + (b.rElbow[1] - a.rElbow[1]) * t];
  return out;
}

/** The pose's own motion at `frame`, scaled by `k` (0 while still arriving). */
function idle(name: PoseName, p: Pose, frame: number, k: number): Pose {
  const out = { ...p, lHand: [...p.lHand] as Pt, rHand: [...p.rHand] as Pt };
  out.sink += Math.sin(frame * 0.09) * 1.5; // breathing
  if (name === 'type') {
    out.lHand[1] -= Math.abs(Math.sin(frame * 0.95)) * 9 * k;
    out.rHand[1] -= Math.abs(Math.sin(frame * 0.95 + 1.3)) * 9 * k;
    out.lHand[0] += Math.sin(frame * 0.37) * 6 * k;
    out.rHand[0] += Math.sin(frame * 0.29 + 2) * 6 * k;
    out.headY += Math.sin(frame * 0.5) * 1.2 * k;
  }
  if (name === 'stressed') {
    // Snaps between the phone and the screen, about twice a second.
    const s = Math.max(-1, Math.min(1, Math.sin(frame * 0.27) * 2.4));
    out.yaw = s * 0.9 * k;
    out.headX = s * 4 * k;
    out.lHand[1] += Math.sin(frame * 0.27) * 4 * k;
  }
  if (name === 'headInHands') {
    out.headX += Math.sin(frame * 0.11) * 5 * k;
    out.tilt += Math.sin(frame * 0.11) * 3 * k;
    out.lHand[0] += Math.sin(frame * 0.11) * 5 * k;
    out.rHand[0] += Math.sin(frame * 0.11) * 5 * k;
  }
  if (name === 'relieved') out.sink += Math.sin(frame * 0.06) * 2.5 * k;
  if (name === 'calm') out.tilt += Math.sin(frame * 0.05) * 1.5 * k;
  // Blinks, unless the eyes are already shut.
  if (out.eyeOpen > 0.5 && frame % 83 < 3) {
    out.eyeOpen = 0.05;
    out.closed = 'squeeze';
  }
  return out;
}

export interface PoseKey {
  at: number;
  pose: PoseName;
}

const HIP: Pt = [310, 500];
const rotate = ([x, y]: Pt, deg: number, [ox, oy]: Pt = HIP): Pt => {
  const r = (deg * Math.PI) / 180;
  return [
    ox + (x - ox) * Math.cos(r) - (y - oy) * Math.sin(r),
    oy + (x - ox) * Math.sin(r) + (y - oy) * Math.cos(r),
  ];
};

/** The 276 × 160 monitor screen, in the character's own coordinates (for drawing on it). */
export const SCREEN = { x: 478, y: 226, w: 276, h: 160 };

export function Character({
  keys,
  screen,
  cups = 1,
  stickies = 0,
  buzz = false,
  clickAt,
  desk = true,
  viewBox = '0 120 800 400',
}: {
  keys: PoseKey[];
  /** Drawn on the monitor, in SCREEN coordinates (0,0 is its top left). */
  screen?: ReactNode;
  /** Coffee cups on the desk, the first one being the one he drinks from. */
  cups?: number;
  /** Sticky notes stuck around the monitor. */
  stickies?: number;
  /** The phone on the desk buzzes. */
  buzz?: boolean;
  /** The frame his finger presses the mouse (approve). */
  clickAt?: number;
  desk?: boolean;
  /** The default crops to the desk top; '0 0 800 600' shows everything. */
  viewBox?: string;
}) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  // The pose at this frame: spring from the previous key's pose into the current one.
  let i = 0;
  while (i + 1 < keys.length && keys[i + 1]!.at <= frame) i++;
  const key = keys[i]!;
  const prev = POSES[keys[Math.max(0, i - 1)]!.pose];
  const t =
    i === 0 ? 1 : spring({ frame: frame - key.at, fps, config: { damping: 13, stiffness: 140, mass: 0.7 } });
  const p = idle(key.pose, blend(prev, POSES[key.pose], t), frame, Math.min(1, t));

  if (clickAt !== undefined) {
    const d = frame - clickAt;
    if (d >= -3 && d <= 4) p.rHand[1] += d <= 0 ? 4 + d : 4 - d;
  }

  const sy = 314 - p.hunch * 16 + p.sink;
  const lS = rotate([250, sy + 10], p.lean);
  const rS = rotate([370, sy + 10], p.lean);
  const head: Pt = rotate([310 + p.headX, 220 + p.headY + p.sink * 0.8], p.lean);
  const left = { e: p.lElbow, h: p.lHand };
  const right = { e: p.rElbow, h: p.rHand };
  const arms = (
    <>
      <Arm s={lS} e={left.e} h={left.h} />
      <Arm s={rS} e={right.e} h={right.h} />
    </>
  );

  return (
    <svg viewBox={viewBox} width="100%" height="100%">
      {/* Chair */}
      <g transform={`rotate(${p.lean * 1.6} ${HIP[0]} ${HIP[1]})`}>
        <rect x={226} y={238 + p.sink * 0.5} width={168} height={260} rx={30} style={fill(C.chair)} />
        <rect
          x={226}
          y={238 + p.sink * 0.5}
          width={168}
          height={260}
          rx={30}
          fill="none"
          style={stroke(T.line2)}
          strokeWidth={2}
        />
      </g>

      {p.armsBehind ? arms : null}

      {/* Torso, neck, head */}
      <g transform={`rotate(${p.lean} ${HIP[0]} ${HIP[1]})`}>
        <path
          d={`M236 ${sy + 26} Q236 ${sy} 262 ${sy - 4} L358 ${sy - 4} Q384 ${sy} 384 ${sy + 26} L376 520 L244 520 Z`}
          style={fill(C.shirt)}
        />
        <path
          d={`M292 ${sy - 4} L310 ${sy + 22} L328 ${sy - 4}`}
          fill="none"
          style={stroke(C.shirtShade)}
          strokeWidth={4}
          strokeLinejoin="round"
        />
        <path d={`M310 ${sy + 30} L310 520`} style={stroke(C.shirtShade)} strokeWidth={2} />
      </g>
      <rect
        x={head[0] - 15}
        y={head[1] + 30}
        width={30}
        height={Math.max(10, sy - head[1] - 22)}
        rx={8}
        style={fill(C.skinShade)}
      />
      <Head p={p} at={head} />

      {desk ? (
        <Desk
          cups={cups}
          holding={p.hold === 'cup'}
          buzz={buzz && p.hold !== 'phone'}
          frame={frame}
          screen={screen}
          stickies={stickies}
        />
      ) : null}

      {p.armsBehind ? null : arms}
      {p.hold === 'cup' ? (
        <Mug x={left.h[0] + 16} y={left.h[1] - 8} steam={p.eyeOpen > 0.5} frame={frame} />
      ) : null}
      {p.hold === 'phone' ? <HeldPhone x={left.h[0]} y={left.h[1]} frame={frame} /> : null}
      {p.hold !== 'none' ? <circle cx={left.h[0]} cy={left.h[1]} r={13} style={fill(C.skin)} /> : null}
    </svg>
  );
}

function Arm({ s, e, h }: { s: Pt; e: Pt; h: Pt }) {
  return (
    <g strokeLinecap="round" fill="none">
      <path d={`M${s[0]} ${s[1]} L${e[0]} ${e[1]}`} style={stroke(C.shirt)} strokeWidth={30} />
      <path d={`M${e[0]} ${e[1]} L${h[0]} ${h[1]}`} style={stroke(C.skin)} strokeWidth={22} />
      <circle cx={e[0]} cy={e[1]} r={14} style={fill(C.shirt)} />
      <circle cx={h[0]} cy={h[1]} r={13} style={fill(C.skin)} />
    </g>
  );
}

function Head({ p, at: [cx, cy] }: { p: Pose; at: Pt }) {
  const fx = p.yaw * 18;
  const fy = p.look * 5;
  const squash = 1 - Math.abs(p.yaw) * 0.12;
  const eyeX = 19 * squash;
  const open = p.eyeOpen;
  return (
    <g transform={`rotate(${p.tilt} ${cx} ${cy + 40})`}>
      <circle cx={cx - 52 - p.yaw * 6} cy={cy + 6} r={11} style={fill(C.skinShade)} />
      <circle cx={cx + 52 - p.yaw * 6} cy={cy + 6} r={11} style={fill(C.skinShade)} />
      <circle cx={cx} cy={cy} r={54} style={fill(C.skin)} />
      {/* Hair: a cap with a side fringe, turning a little against the face. */}
      <path
        d={`M${cx - 56} ${cy + 2} C${cx - 62} ${cy - 80} ${cx + 62} ${cy - 80} ${cx + 56} ${cy + 2}
            C${cx + 50} ${cy - 30} ${cx + 30 - p.yaw * 10} ${cy - 40} ${cx + 4 - p.yaw * 12} ${cy - 43}
            C${cx - 24} ${cy - 46} ${cx - 46} ${cy - 32} ${cx - 56} ${cy + 2} Z`}
        style={fill(C.hair)}
      />
      <g transform={`translate(${cx + fx} ${cy + fy})`}>
        {[-1, 1].map((side) => {
          const x = side * eyeX;
          return (
            <g key={side}>
              {open > 0.25 ? (
                <ellipse
                  cx={x + p.yaw * 2}
                  cy={2}
                  rx={6.2 * p.eyeSize}
                  ry={8.2 * p.eyeSize * open}
                  style={fill(C.hair)}
                />
              ) : p.closed === 'happy' ? (
                <path
                  d={`M${x - 7} 4 Q${x} -5 ${x + 7} 4`}
                  fill="none"
                  style={stroke(C.hair)}
                  strokeWidth={4}
                  strokeLinecap="round"
                />
              ) : (
                <path
                  d={`M${x - 7} 2 L${x + 7} 2`}
                  fill="none"
                  style={stroke(C.hair)}
                  strokeWidth={4}
                  strokeLinecap="round"
                />
              )}
              <path
                d={`M${x - 10} 0 L${x + 10} 0`}
                transform={`translate(0 ${-20 + p.browY - (p.eyeSize - 1) * 14}) rotate(${side * -p.brow} ${x} 0)`}
                style={stroke(C.hair)}
                strokeWidth={5}
                strokeLinecap="round"
              />
            </g>
          );
        })}
        <path
          d={`M${-10 * p.mouthW} 26 Q0 ${26 + p.mouth * 10} ${10 * p.mouthW} 26`}
          fill="none"
          style={stroke(C.hair)}
          strokeWidth={4}
          strokeLinecap="round"
        />
      </g>
      {p.sweat > 0.05 ? (
        <path
          d={`M${cx + 46} ${cy - 26} q6 10 0 14 q-6 -4 0 -14 Z`}
          style={{ fill: T.info, opacity: p.sweat * 0.9 }}
        />
      ) : null}
    </g>
  );
}

function Desk({
  cups,
  holding,
  buzz,
  frame,
  screen,
  stickies,
}: {
  cups: number;
  holding: boolean;
  buzz: boolean;
  frame: number;
  screen?: ReactNode;
  stickies: number;
}) {
  const jitter = buzz ? Math.sin(frame * 2.7) * 2.5 : 0;
  const deskCups = Array.from({ length: cups }, (_, i) => i).filter((i) => !(i === 0 && holding));
  return (
    <g>
      {/* Monitor */}
      <path d="M600 410 L632 410 L640 424 L592 424 Z" style={fill(C.desk)} />
      <rect x={466} y={214} width={300} height={196} rx={12} style={fill(C.deskFront)} />
      <rect
        x={466}
        y={214}
        width={300}
        height={196}
        rx={12}
        fill="none"
        style={stroke(T.line2)}
        strokeWidth={2}
      />
      <svg x={SCREEN.x} y={SCREEN.y} width={SCREEN.w} height={SCREEN.h} style={{ overflow: 'hidden' }}>
        <rect width={SCREEN.w} height={SCREEN.h} rx={4} style={fill(T.subtle)} />
        {screen}
      </svg>
      {Array.from({ length: stickies }, (_, i) => {
        const spots: Array<[number, number, number]> = [
          [470, 206, -8],
          [700, 210, 6],
          [458, 300, -4],
          [740, 330, 9],
          [560, 372, -6],
          [650, 228, 4],
          [500, 250, 7],
          [690, 300, -9],
          [600, 300, 3],
          [520, 340, -3],
          [720, 260, 5],
          [620, 250, -7],
        ];
        const [x, y, r] = spots[i % spots.length]!;
        return (
          <g key={i} transform={`rotate(${r} ${x + 22} ${y + 22})`}>
            <rect x={x} y={y} width={44} height={44} style={fill(i % 3 === 2 ? C.stickyPink : C.sticky)} />
            <path
              d={`M${x + 8} ${y + 16} h26 M${x + 8} ${y + 26} h20`}
              style={stroke('rgba(0,0,0,.35)')}
              strokeWidth={3}
              strokeLinecap="round"
            />
          </g>
        );
      })}
      {/* Desk */}
      <rect x={30} y={420} width={760} height={16} rx={4} style={fill(C.desk)} />
      <rect x={30} y={434} width={760} height={170} style={fill(C.deskFront)} />
      <path d="M34 421 H786" style={stroke(T.line2)} strokeWidth={2} />
      {/* Keyboard and mouse */}
      <path d="M252 426 L368 426 L360 414 L260 414 Z" style={fill('#2c2d33')} />
      <ellipse cx={432} cy={420} rx={13} ry={7} style={fill('#2c2d33')} />
      {/* Phone, face up */}
      <g transform={`translate(${jitter} 0)`}>
        <path d="M118 424 L186 424 L176 412 L128 412 Z" style={fill(C.phone)} />
        <path
          d="M124 422 L180 422 L172 414 L132 414 Z"
          style={{ fill: buzz ? T.info : '#1d1e22', opacity: buzz ? 0.9 : 1 }}
        />
        {buzz ? (
          <g
            fill="none"
            style={stroke(T.text2)}
            strokeWidth={3}
            strokeLinecap="round"
            opacity={0.5 + 0.5 * Math.abs(Math.sin(frame * 0.6))}
          >
            <path d="M108 404 q-6 8 0 16" />
            <path d="M196 404 q6 8 0 16" />
          </g>
        ) : null}
      </g>
      {deskCups.map((i) => {
        const xs = [172, 404, 96, 444, 720, 230];
        return <Mug key={i} x={xs[i % xs.length]!} y={400} steam={false} frame={frame} />;
      })}
    </g>
  );
}

function Mug({ x, y, steam, frame }: { x: number; y: number; steam: boolean; frame: number }) {
  return (
    <g>
      <path
        d={`M${x + 16} ${y - 12} q14 0 14 12 q0 12 -14 12`}
        fill="none"
        style={stroke(C.mug)}
        strokeWidth={5}
      />
      <rect x={x - 17} y={y - 20} width={34} height={40} rx={6} style={fill(C.mug)} />
      <ellipse cx={x} cy={y - 20} rx={16} ry={4} style={fill(C.coffee)} />
      {steam
        ? [0, 1].map((k) => (
            <path
              key={k}
              d={`M${x - 6 + k * 12} ${y - 30} q-6 -10 0 -18 q6 -8 0 -16`}
              fill="none"
              style={{ stroke: T.muted, opacity: 0.25 + 0.25 * Math.sin(frame * 0.15 + k * 2) }}
              strokeWidth={3}
              strokeLinecap="round"
            />
          ))
        : null}
    </g>
  );
}

function HeldPhone({ x, y, frame }: { x: number; y: number; frame: number }) {
  const lit = 0.75 + 0.25 * Math.sin(frame * 0.5);
  return (
    <g transform={`rotate(-8 ${x} ${y})`}>
      <rect x={x - 18} y={y - 60} width={36} height={64} rx={7} style={fill(C.phone)} />
      <rect
        x={x - 14}
        y={y - 55}
        width={28}
        height={50}
        rx={3}
        style={{ fill: C.whatsapp, opacity: lit * 0.85 }}
      />
      <circle cx={x + 14} cy={y - 58} r={8} style={fill(C.alarm)} />
    </g>
  );
}
