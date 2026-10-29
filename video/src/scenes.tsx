import type { ReactNode } from 'react';
import { AbsoluteFill, Easing, interpolate, Sequence, useCurrentFrame, useVideoConfig } from 'remotion';
import { ShotPiece, ShotView, type CameraKey } from './camera';
import { Caption, Cursor, FactChip, RoleChip, Ring, Spotlight } from './overlays';
import { safeFraction } from './layout';
import { useScene } from './scene';
import { box, clip, phoneShot, shot, union, type Box, type Shot } from './shots';
import { beatFrames, type SceneId } from './timeline';

// Every number and name on screen comes from the screenshots of the seeded demo (09-demo §1.5); the
// only text added is the captions, the role chips and the "Drafted in 41 s" fact (Q-1194 was received
// at 09:41:20 and drafted at 09:42:01 in the seed).

/** Sound cues per scene, in frames from the scene's start. */
export const CUES: Partial<Record<SceneId, Array<{ at: number; sound: 'click' | 'chime' | 'whoosh' }>>> = {
  inbox: [{ at: 0, sound: 'whoosh' }],
  pricing: [
    { at: 0, sound: 'whoosh' },
    { at: 146, sound: 'chime' },
  ],
  documents: [
    { at: 0, sound: 'whoosh' },
    { at: 66, sound: 'chime' },
  ],
  invoice: [
    { at: 0, sound: 'whoosh' },
    { at: 62, sound: 'chime' },
  ],
  montage: [{ at: 0, sound: 'whoosh' }],
  approve: [
    { at: 0, sound: 'whoosh' },
    { at: 60, sound: 'click' },
    { at: 63, sound: 'chime' },
  ],
  brief: [{ at: 0, sound: 'whoosh' }],
  end: [{ at: 0, sound: 'whoosh' }],
};

const useFormat = () => useScene().format;

/** The first `h` CSS pixels of a box (or of the page), for tall lists the camera should open at the top. */
const head = (b: Box, h: number): Box => ({ ...b, h: Math.min(b.h, h) });
const top = (s: Shot, h: number): Box => ({ x: 0, y: 0, w: s.width, h });

function Brand({ size }: { size: number }) {
  // The kit's Logo (packages/ui/src/logo.tsx) at font size `size`: mark = size, gap = 0.27 × size.
  const f = size * 0.62;
  return (
    <span
      role="img"
      aria-label="Marsa"
      style={{ display: 'inline-flex', alignItems: 'center', gap: f * 0.27, color: 'var(--text)' }}
    >
      <svg width={f} height={f} viewBox="0 0 48 48" fill="none" aria-hidden="true">
        <path
          d="M28.45 36.22A13 13 0 1 1 37 24"
          stroke="currentColor"
          strokeWidth={5}
          strokeLinecap="round"
        />
        <circle cx={24} cy={24} r={4} style={{ fill: 'var(--accent)' }} />
      </svg>
      <span
        aria-hidden="true"
        style={{
          fontSize: f,
          fontWeight: 600,
          letterSpacing: '-0.05em',
          lineHeight: 1,
          transform: 'translateY(-0.09em)',
        }}
      >
        marsa
      </span>
    </span>
  );
}

function Rise({ from, children }: { from: number; children: ReactNode }) {
  const frame = useCurrentFrame();
  const t = interpolate(frame, [from, from + 14], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });
  return <div style={{ opacity: t, transform: `translateY(${(1 - t) * 18}px)` }}>{children}</div>;
}

// ---- 1. Title ------------------------------------------------------------------------------------

export function Title() {
  const { width, height } = useVideoConfig();
  const portrait = height > width;
  const frame = useCurrentFrame();
  const scale = interpolate(frame, [0, 90], [0.97, 1], { extrapolateRight: 'clamp' });
  return (
    <AbsoluteFill style={{ background: 'var(--bg)', alignItems: 'center', justifyContent: 'center' }}>
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: portrait ? 56 : 44,
          transform: `scale(${scale})`,
        }}
      >
        <Rise from={2}>
          <Brand size={portrait ? 132 : 116} />
        </Rise>
        <Rise from={12}>
          <div
            style={{
              fontFamily: 'Geist',
              fontWeight: 600,
              fontSize: portrait ? 64 : 58,
              letterSpacing: '-0.025em',
              color: 'var(--text-2)',
              textAlign: 'center',
              maxWidth: portrait ? 860 : 1300,
              lineHeight: 1.15,
            }}
          >
            An AI crew for Gulf freight forwarders
          </div>
        </Rise>
      </div>
    </AbsoluteFill>
  );
}

// ---- 2. Work piling up (Mission Control: the closest real screen to an inbox, see DECISIONS) -----

export function Inbox() {
  const format = useFormat();
  const s = shot(format, 'mission');
  const landscape = format === 'landscape';
  const rows = ['d0', 'd1', 'd2', 'd3', 'd4', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5'].filter(
    (k) => s.boxes[k] && (landscape || k.startsWith('d')),
  );
  const frame = useCurrentFrame();
  const target = landscape
    ? union(box(s, 'decisions'), box(s, 'activity'))
    : union(...rows.map((k) => box(s, k)));
  // Rows arrive one after another, each a piece of the real screenshot over an empty card.
  const order = landscape ? ['d0', 'a0', 'd1', 'a1', 'd2', 'a2', 'd3', 'a3', 'd4', 'a4', 'a5'] : rows;
  const inner = (
    <>
      {rows.map((k) => {
        const b = box(s, k);
        const at = 4 + order.indexOf(k) * (landscape ? 3 : 6);
        const t = interpolate(frame, [at, at + 9], [0, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
          easing: Easing.out(Easing.cubic),
        });
        return (
          <div key={k}>
            <div
              style={{
                position: 'absolute',
                left: b.x - 2,
                top: b.y - 2,
                width: b.w + 4,
                height: b.h + 4,
                background: 'var(--surface)',
              }}
            />
            <ShotPiece shot={s} b={b} style={{ opacity: t, transform: `translateY(${(1 - t) * 16}px)` }} />
          </div>
        );
      })}
    </>
  );
  return (
    <>
      <ShotView shot={s} keys={[{ at: 0, target, pad: landscape ? 20 : 12 }]} drift={0.035} inner={inner} />
      <Caption text="Your team copies, checks, chases all day" />
    </>
  );
}

// ---- 3. Pricing Officer ---------------------------------------------------------------------------

export function Pricing() {
  const format = useFormat();
  const s = shot(format, 'pricing');
  const landscape = format === 'landscape';
  const request = box(s, 'request');
  const keys: CameraKey[] = landscape
    ? [
        { at: 0, target: request, pad: 40 },
        { at: 78, target: box(s, 'header'), pad: 40 },
        { at: 128, target: box(s, 'breakdown'), pad: 24, anchorY: 0.4 },
        // The options switch heads the price (the reply below it would not fit beside it).
        { at: 186, target: union(box(s, 'options'), box(s, 'breakdown')), pad: 24 },
      ]
    : [
        { at: 0, target: request, pad: 16 },
        { at: 78, target: union(box(s, 'header'), box(s, 'breakdown')), pad: 12 },
        { at: 186, target: box(s, 'options'), pad: 20 },
      ];
  return (
    <>
      <ShotView
        shot={s}
        keys={keys}
        overlay={(p) => (
          <>
            <Ring project={p} b={request} from={14} until={76} />
            <FactChip
              project={p}
              b={box(s, landscape ? 'received' : 'header')}
              text="Drafted in 41 s"
              from={92}
              side={landscape ? 'right' : 'below'}
            />
            {landscape ? (
              <Ring
                project={p}
                b={clip(box(s, 'total'), box(s, 'breakdown'))}
                from={146}
                until={184}
                pad={4}
              />
            ) : null}
            <Ring project={p} b={box(s, 'options')} from={204} pad={landscape ? 10 : 8} />
          </>
        )}
      />
      <Caption text="Quote requests priced in seconds" role="Pricing Officer" />
    </>
  );
}

// ---- 4. Documentation Officer --------------------------------------------------------------------

export function Documents() {
  const format = useFormat();
  const s = shot(format, 'check');
  const landscape = format === 'landscape';
  const weight = box(s, 'weight');
  const keys: CameraKey[] = landscape
    ? [
        { at: 0, target: union(box(s, 'title'), head(box(s, 'table'), 330)), pad: 30 },
        { at: 54, target: union(weight, head(box(s, 'table'), 70)), pad: 40 },
        { at: 140, target: union(box(s, 'bl'), box(s, 'pl')), pad: 30 },
      ]
    : [
        { at: 0, target: union(box(s, 'title'), head(box(s, 'fix'), 120)), pad: 12, anchorY: 0.2 },
        { at: 54, target: weight, pad: 30 },
        { at: 140, target: box(s, 'bl'), pad: 16 },
      ];
  return (
    <>
      <ShotView
        shot={s}
        keys={keys}
        overlay={(p) => (
          <>
            <Spotlight project={p} b={weight} from={66} until={136} pad={4} />
            <Ring project={p} b={weight} from={66} until={136} tone="crit" pad={4} />
            <Ring project={p} b={box(s, 'bl')} from={160} tone="crit" />
            {landscape ? <Ring project={p} b={box(s, 'pl')} from={168} tone="ok" /> : null}
          </>
        )}
      />
      <Caption text="Document mistakes caught before they cost you" role="Documentation Officer" />
    </>
  );
}

// ---- 5. Accounts Payable Officer -----------------------------------------------------------------

export function Invoice() {
  const format = useFormat();
  const s = shot(format, 'invoice');
  const landscape = format === 'landscape';
  const sums = union(box(s, 'subtotal'), box(s, 'printed'));
  const keys: CameraKey[] = landscape
    ? [
        { at: 0, target: union(box(s, 'header'), box(s, 'lines')), pad: 24 },
        { at: 44, target: union(box(s, 'gap'), sums), pad: 40, anchorY: 0.4 },
      ]
    : [
        { at: 0, target: union(box(s, 'gap'), head(box(s, 'lines'), 520)), pad: 12 },
        { at: 30, target: union({ ...sums, x: 16, w: 358 }), pad: 24 },
      ];
  const printed = landscape ? box(s, 'printed') : { ...box(s, 'printed'), x: 31, w: 328 };
  const correct = landscape ? box(s, 'correct') : { ...box(s, 'correct'), x: 31, w: 328 };
  return (
    <>
      <ShotView
        shot={s}
        keys={keys}
        overlay={(p) => (
          <>
            <Ring project={p} b={correct} from={74} tone="ok" pad={4} />
            <Ring project={p} b={printed} from={62} tone="crit" pad={4} />
          </>
        )}
      />
      <Caption text="Every supplier invoice checked" role="Accounts Payable Officer" />
    </>
  );
}

// ---- 6. The rest of the crew, one beat pair each -------------------------------------------------

interface Item {
  role: string;
  shot: string;
  target: (s: Shot, landscape: boolean) => Box;
  /** A phone screen: shown from the 390 px capture as a card cut to `target`, in both formats. */
  phone?: boolean;
}

/**
 * A card cut to exactly `target` of a phone capture, centred above the lower third: for short phone
 * messages, which would leave a full phone screen mostly empty.
 */
function snippet(target: Box, pad: number, width: number, height: number): Box {
  const zoom = width > height ? 2.8 : 3;
  const w = (target.w + pad * 2) * zoom;
  const h = (target.h + pad * 2) * zoom;
  const safe = height * safeFraction(width, height);
  return { x: (width - w) / 2, y: Math.max(40, (safe - h) / 2), w, h };
}

/** The simulator's messages: the bottom of the phone, without its message bar. */
const messages = (phone: Box, h: number): Box => ({ ...phone, y: phone.y + phone.h - 90 - h, h });

const MONTAGE: Item[] = [
  { role: 'Operations Coordinator', shot: 'shipment', target: (s) => box(s, 'emails') },
  { role: 'Shipment Controller', shot: 'shipment', target: (s, l) => box(s, l ? 'chase' : 'chaseText') },
  { role: 'Procurement Officer', shot: 'procurement', target: (s) => box(s, 'partners') },
  { role: 'Sales Coordinator', shot: 'sales', target: (s) => box(s, 'checkin') },
  // The simulator's conversation opens at its latest messages, at the bottom of the phone.
  {
    role: 'Customer Service Officer',
    shot: 'service',
    target: (s) => messages(box(s, 'phone'), 190),
    phone: true,
  },
  // On the phone, the decision above its Approve & bill bar, which then sits clear of the caption.
  {
    role: 'Cost Controller',
    shot: 'cost',
    target: (s, l) => {
      const approve = box(s, 'approve');
      return l ? box(s, 'header') : union(approve, { ...approve, y: approve.y - 420 });
    },
  },
  {
    role: 'Credit Controller',
    shot: 'credit',
    target: (s) => box(s, 'balance'),
  },
  {
    role: 'Tender Analyst',
    shot: 'tender',
    target: (s, l) => (l ? union(box(s, 'title'), box(s, 'priced')) : top(s, 520)),
  },
  { role: 'Knowledge Officer', shot: 'ask', target: (s) => top(s, 700) },
];

function MontageItem({ item }: { item: Item }) {
  const format = useFormat();
  const { width, height } = useVideoConfig();
  const landscape = format === 'landscape';
  if (item.phone) {
    const s = phoneShot(item.shot);
    const target = item.target(s, false);
    return (
      <>
        <ShotView
          shot={s}
          frame={snippet(target, 10, width, height)}
          keys={[{ at: 0, target, pad: 10 }]}
          drift={0.03}
        />
        <RoleChip role={item.role} from={0} />
      </>
    );
  }
  const s = shot(format, item.shot);
  return (
    <>
      <ShotView
        shot={s}
        keys={[
          {
            at: 0,
            target: item.target(s, landscape),
            pad: landscape ? 28 : 14,
            anchorY: landscape ? 0.5 : 0.35,
          },
        ]}
        drift={0.05}
      />
      <RoleChip role={item.role} from={0} />
    </>
  );
}

export function Montage() {
  const format = useFormat();
  const s = shot(format, 'crew');
  const landscape = format === 'landscape';
  const opener = beatFrames(4);
  const each = beatFrames(2);
  const { duration } = useScene();
  return (
    <>
      <ShotView
        shot={s}
        keys={[{ at: 0, target: landscape ? top(s, 860) : top(s, 700), pad: 0 }]}
        drift={0.03}
      />
      {MONTAGE.map((item, i) => (
        <Sequence
          key={item.role}
          from={opener + i * each}
          durationInFrames={i === MONTAGE.length - 1 ? duration - opener - i * each : each + 4}
        >
          <Fade frames={4}>
            <MontageItem item={item} />
          </Fade>
        </Sequence>
      ))}
      <Caption text="A crew member for every team" from={4} />
    </>
  );
}

function Fade({ frames, children }: { frames: number; children: ReactNode }) {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ opacity: interpolate(frame, [0, frames], [0, 1], { extrapolateRight: 'clamp' }) }}>
      {children}
    </AbsoluteFill>
  );
}

// ---- 7. Approve ----------------------------------------------------------------------------------

export function Approve() {
  const format = useFormat();
  const before = shot(format, 'pricing');
  const after = shot(format, 'approved');
  const landscape = format === 'landscape';
  const approve = box(before, 'approve');
  const frame = useCurrentFrame();
  const target = landscape ? box(before, 'header') : union(approve, { ...approve, y: approve.y - 420 });
  const afterTarget = box(after, 'header');
  const swap = interpolate(frame, [70, 80], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <>
      <ShotView
        shot={before}
        keys={[{ at: 0, target, pad: landscape ? 28 : 16 }]}
        drift={0.02}
        overlay={(p) => (
          <>
            <Ring project={p} b={approve} from={20} until={70} radius={30} pad={6} />
            <Cursor project={p} b={approve} from={14} clickAt={60} />
          </>
        )}
      />
      {swap > 0 ? (
        <AbsoluteFill style={{ opacity: swap }}>
          <ShotView
            shot={after}
            keys={[{ at: 0, target: afterTarget, pad: landscape ? 28 : 16 }]}
            drift={0.02}
          />
        </AbsoluteFill>
      ) : null}
      <Caption text="Nothing leaves without your OK" />
    </>
  );
}

// ---- 8. Chief of Staff ---------------------------------------------------------------------------

export function Brief() {
  const { width, height } = useVideoConfig();
  // The owner reads it on a phone, so this is the 390 px capture. Only today's decisions are shown, in
  // a card cut to exactly those lines: the seeded brief's "Yesterday" lines read 0 quotes won and AED 0
  // flagged (DECISIONS B98), which would contradict the scenes before it.
  const s = phoneShot('brief');
  const brief = box(s, 'brief');
  const decide = box(s, 'decide');
  // Starts right at the heading: one pixel higher and the last "Yesterday" line shows.
  const pad = 8;
  const decisions = { x: brief.x, y: decide.y - 2, w: brief.w, h: brief.y + brief.h - decide.y + 2 };
  const card = snippet(decisions, pad, width, height);
  return (
    <>
      <ShotView shot={s} frame={card} keys={[{ at: 0, target: decisions, pad }]} drift={0.02} />
      <Caption text="A brief for the owner every morning" role="Chief of Staff" />
    </>
  );
}

// ---- 9. End card ---------------------------------------------------------------------------------

export function End() {
  const { width, height } = useVideoConfig();
  const portrait = height > width;
  return (
    <AbsoluteFill style={{ background: 'var(--bg)', alignItems: 'center', justifyContent: 'center' }}>
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: portrait ? 60 : 44,
          textAlign: 'center',
        }}
      >
        <Rise from={4}>
          <Brand size={portrait ? 112 : 96} />
        </Rise>
        <Rise from={12}>
          <div
            style={{
              fontFamily: 'Geist',
              fontWeight: 600,
              fontSize: portrait ? 72 : 66,
              letterSpacing: '-0.025em',
              color: 'var(--text)',
            }}
          >
            Book a 20-minute visit
          </div>
        </Rise>
        <Rise from={20}>
          <div
            style={{
              display: 'flex',
              flexDirection: portrait ? 'column' : 'row',
              gap: portrait ? 22 : 36,
              alignItems: 'center',
              fontFamily: 'Geist',
              fontWeight: 600,
              fontSize: portrait ? 48 : 40,
              color: 'var(--text-2)',
            }}
          >
            <span style={{ color: 'var(--accent-text)' }}>usemarsa.com</span>
            {portrait ? null : <span style={{ color: 'var(--muted)' }}>·</span>}
            <span className="num">+971 55 807 7451</span>
          </div>
        </Rise>
      </div>
    </AbsoluteFill>
  );
}

export const SCENE_COMPONENTS: Record<SceneId, () => ReactNode> = {
  title: Title,
  inbox: Inbox,
  pricing: Pricing,
  documents: Documents,
  invoice: Invoice,
  montage: Montage,
  approve: Approve,
  brief: Brief,
  end: End,
};
