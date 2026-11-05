import { AbsoluteFill, Freeze, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import type { Box } from '../../shots';
import { clamp, easeOut, Shake, SPRING } from '../motion';
import { C, T } from '../theme';
import { LOST_FREEZE } from '../timing';
import {
  ChatTile,
  Desk,
  InboxScreen,
  NoticeCard,
  StressTint,
  WallClock,
  type ChatReply,
  type Notice,
} from './desk';
import { onBeat, wordFrame, type Cue, type SceneDef, type SceneProps } from './types';
import type { PoseKey } from '../Character';

// Scenes 1–4: the pricing desk before Marsa. A dramatisation, busy on purpose; the customers and the
// suppliers are the demo tenant's fictional ones.

// ---- 1. Calm before -----------------------------------------------------------------------------

function Calm({ portrait }: SceneProps) {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const push = 1 + 0.05 * interpolate(frame, [0, durationInFrames], [0, 1], clamp);
  const stage: Box = portrait ? { x: -40, y: 280, w: 1160, h: 580 } : { x: 210, y: 170, w: 1500, h: 750 };
  return (
    <AbsoluteFill style={{ scale: String(push) }}>
      <WallClock {...(portrait ? { x: 170, y: 330, r: 64 } : { x: 300, y: 250, r: 70 })} hours={8} />
      <Desk
        box={stage}
        keys={[
          { at: 0, pose: 'calm' },
          { at: 20, pose: 'sip' },
          { at: 68, pose: 'calm' },
        ]}
        screen={<InboxScreen unread={0} />}
      />
    </AbsoluteFill>
  );
}

// ---- 2. The flood -----------------------------------------------------------------------------

const NOTICES: Notice[] = [
  { kind: 'mail', from: 'Gulf Steel Works', text: 'RFQ: 2 x 40HC Jebel Ali → Hamburg' },
  { kind: 'mail', from: 'Horizon Foods', text: 'URGENT: reefer rates Dubai → Mombasa' },
  { kind: 'whatsapp', from: 'Oasis Medical Supplies', text: 'Any update on my quote??' },
  { kind: 'mail', from: 'Al Noor Trading', text: 'RFQ: air DXB → LHR, 320 kg' },
  { kind: 'mail', from: 'Bluewave Textiles', text: 'RFQ: 1 x 20GP Jebel Ali → Karachi' },
  { kind: 'whatsapp', from: 'Al Barsha Spices', text: 'Need the price before 3 pm' },
  { kind: 'mail', from: 'Arabian Building Supplies', text: 'RFQ: 2 x 20ft DG paint → Rotterdam' },
  { kind: 'mail', from: 'Al Majid Trading', text: 'RFQ: air DXB → FRA, 480 kg' },
  { kind: 'whatsapp', from: 'Horizon Foods', text: 'Hello?? Rates please' },
  { kind: 'mail', from: 'Gulf Steel Works', text: 'URGENT: breakbulk Jebel Ali → Mundra' },
];

/** When each notification lands: further apart at first, then faster and faster. */
function floodTimes(end: number): number[] {
  const out: number[] = [];
  let t = 4;
  let gap = 18;
  while (t < end) {
    out.push(Math.round(t));
    t += gap;
    gap = Math.max(3, gap * 0.8);
  }
  return out;
}

function Flood({ scene, portrait }: SceneProps) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const times = floodTimes(scene.duration - 10);
  const landed = times.filter((t) => frame >= t).length;
  const build = interpolate(frame, [0, scene.duration], [0, 1], clamp);
  const slams = slamFrames(scene);
  const word = slams.reduce((acc, at, i) => (frame >= at ? i : acc), -1);
  const words = ['RFQ', 'URGENT', 'RFQ'];
  const stage: Box = portrait ? { x: -40, y: 280, w: 1160, h: 580 } : { x: 20, y: 190, w: 1220, h: 610 };
  // Newest on top; older ones slide down and fade into a pile.
  const stackX = portrait ? 80 : 1290;
  const stackY = portrait ? 880 : 140;
  const step = portrait ? 92 : 104;
  const scale = portrait ? 1.6 : 1;
  return (
    <AbsoluteFill>
      <Shake amount={build * 0.8}>
        <WallClock
          {...(portrait ? { x: 170, y: 330, r: 64 } : { x: 130, y: 220, r: 64 })}
          hours={8 + build * 1.5}
        />
        <Desk
          box={stage}
          keys={[
            { at: 0, pose: 'type' },
            { at: 70, pose: 'stressed' },
          ]}
          buzz={frame > 40}
          cups={2}
          screen={<InboxScreen unread={landed * 4 + (landed ? 3 : 0)} />}
        />
        {times.map((t, i) => {
          if (frame < t) return null;
          const age = landed - 1 - i;
          const t0 = spring({ frame: frame - t, fps, config: SPRING });
          const shown = portrait ? 4 : 6;
          if (age >= shown + 2) return null;
          return (
            <div
              key={t}
              style={{
                position: 'absolute',
                left: stackX,
                top: stackY + Math.min(age, shown) * step * (portrait ? 0.55 : 1) + (1 - t0) * -60,
                scale: String((1 - Math.min(age, shown) * 0.035) * (0.85 + 0.15 * t0)),
                transformOrigin: 'left top',
                opacity: (age >= shown ? Math.max(0, 1 - (age - shown + 1) * 0.5) : 1) * Math.min(1, t0 * 2),
                zIndex: 100 - age,
              }}
            >
              <NoticeCard n={NOTICES[i % NOTICES.length]!} scale={scale * (portrait ? 0.6 : 1)} />
            </div>
          );
        })}
        <StressTint amount={build * 0.6} />
      </Shake>
      {word >= 0 ? (
        <Slam
          text={words[word]!}
          at={slams[word]!}
          portrait={portrait}
          gloss={word === 0 ? 'request for quote' : undefined}
        />
      ) : null}
    </AbsoluteFill>
  );
}

/** "RFQ", "URGENT", "RFQ" slam in on the beat nearest each "lands / another / another". */
function slamFrames(scene: SceneProps['scene']): number[] {
  return [2, 4, 6].map((i) => onBeat(scene, wordFrame(scene, i)));
}

function Slam({
  text,
  at,
  portrait,
  gloss,
}: {
  text: string;
  at: number;
  portrait: boolean;
  gloss?: string;
}) {
  const frame = useCurrentFrame();
  const t = interpolate(frame, [at, at + 5], [0, 1], { ...clamp, easing: easeOut });
  return (
    <div
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        top: portrait ? 1330 : 800,
        textAlign: 'center',
        fontFamily: 'Geist',
        letterSpacing: '-0.045em',
        color: text === 'URGENT' ? C.alarm : T.text,
        textShadow: '0 10px 40px rgba(0,0,0,.9)',
      }}
    >
      <div
        style={{
          fontWeight: 900,
          fontSize: portrait ? 210 : 190,
          lineHeight: 0.95,
          scale: String(1.7 - 0.7 * t),
          opacity: t,
        }}
      >
        {text}
      </div>
      {gloss ? (
        <div
          style={{
            fontWeight: 600,
            fontSize: portrait ? 48 : 40,
            letterSpacing: '-0.01em',
            color: T.text2,
            opacity: t,
            marginTop: 10,
          }}
        >
          {gloss}
        </div>
      ) : null}
    </div>
  );
}

function floodCues(scene: SceneProps['scene']): Cue[] {
  const cues: Cue[] = [{ at: 0, sound: 'typing', volume: 0.18 }];
  let last = -99;
  for (const t of floodTimes(scene.duration - 10)) {
    if (t - last < 5) continue;
    cues.push({ at: t, sound: 'ping', volume: 0.3 });
    last = t;
  }
  cues.push({ at: 42, sound: 'buzz', volume: 0.45 }, { at: 92, sound: 'buzz', volume: 0.45 });
  for (const at of slamFrames(scene)) cues.push({ at, sound: 'impact', volume: 0.35 });
  return cues;
}

// ---- 3. The chase -----------------------------------------------------------------------------

const SUPPLIERS = [
  'Meridian Container Line',
  'Coral Bay Logistics',
  'Saltmarsh Shipping',
  'Blue Harbour Lines',
  'Dhow Point Shipping',
];

const REPLIES: ChatReply[][] = [
  [{ kind: 'xlsx', name: 'RATES OCT (2).xlsx', at: 118 }],
  [
    { kind: 'none', at: 82 },
    { kind: 'image', name: 'IMG-2041.jpg', at: 138 },
  ],
  [{ kind: 'pdf', name: 'rates_final_v3.pdf', at: 100 }],
  [{ kind: 'none', at: 88 }],
  [{ kind: 'none', at: 94 }],
];

function chaseTiles(portrait: boolean): Box[] {
  if (portrait) {
    const w = 474;
    const h = 142;
    const g = 16;
    return [0, 1, 2, 3, 4].map((i) => ({
      x: i === 4 ? 48 + (w + g) / 2 : 48 + (i % 2) * (w + g),
      y: 870 + Math.floor(i / 2) * (h + g),
      w,
      h,
    }));
  }
  const w = 420;
  const h = 196;
  const g = 24;
  return [0, 1, 2, 3, 4].map((i) => ({
    x: i === 4 ? 1020 + (w + g) / 2 : 1020 + (i % 2) * (w + g),
    y: 150 + Math.floor(i / 2) * (h + g),
    w,
    h,
  }));
}

function ChaseWorld({
  portrait,
  frame,
  dim = 0,
  keys = [{ at: -30, pose: 'stressed' }],
}: {
  portrait: boolean;
  frame: number;
  dim?: number;
  keys?: PoseKey[];
}) {
  const { fps } = useVideoConfig();
  const k = interpolate(frame, [0, 170], [0, 1], clamp);
  const stage: Box = portrait ? { x: -40, y: 280, w: 1160, h: 580 } : { x: -40, y: 220, w: 1080, h: 540 };
  return (
    <>
      <WallClock
        {...(portrait ? { x: 170, y: 330, r: 64 } : { x: 130, y: 230, r: 64 })}
        hours={9.5 + 9.5 * interpolate(frame, [0, 150], [0, 1], { ...clamp, easing: easeOut })}
      />
      <Desk
        box={stage}
        keys={keys}
        buzz={keys[keys.length - 1]!.pose === 'stressed'}
        cups={2 + Math.floor(k * 4)}
        stickies={Math.floor(k * 10)}
        screen={<InboxScreen unread={47 + Math.floor(k * 80)} />}
      />
      {chaseTiles(portrait).map((b, i) => {
        const t = spring({ frame: frame - i * 3, fps, config: SPRING });
        return (
          <div
            key={SUPPLIERS[i]}
            style={{
              position: 'absolute',
              inset: 0,
              opacity: Math.min(1, t * 2),
              translate: `0 ${(1 - t) * 30}px`,
            }}
          >
            <ChatTile
              box={b}
              supplier={SUPPLIERS[i]!}
              typeAt={10 + i * 12}
              reply={REPLIES[i]!}
              scale={portrait ? 0.92 : 1}
              dim={dim}
              frame={frame}
            />
          </div>
        );
      })}
      <StressTint amount={0.6 + 0.3 * k} />
    </>
  );
}

function Chase({ portrait }: SceneProps) {
  const frame = useCurrentFrame();
  return (
    <Shake amount={0.18}>
      <ChaseWorld portrait={portrait} frame={frame} />
    </Shake>
  );
}

const chaseCues = (): Cue[] => [
  { at: 10, sound: 'typing', volume: 0.18 },
  { at: 40, sound: 'typing', volume: 0.16 },
  { at: 62, sound: 'buzz', volume: 0.4 },
  ...REPLIES.flat()
    .filter((r) => r.kind !== 'none')
    .map((r) => ({ at: r.at, sound: 'ping' as const, volume: 0.3 })),
];

// ---- 4. Lost ------------------------------------------------------------------------------------

function Lost({ portrait }: SceneProps) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const grey = interpolate(frame, [LOST_FREEZE, LOST_FREEZE + 10], [0, 1], clamp);
  const zoom =
    1 + 0.06 * interpolate(frame, [LOST_FREEZE, LOST_FREEZE + 60], [0, 1], { ...clamp, easing: easeOut });
  const slam = LOST_FREEZE + 6;
  const t = interpolate(frame, [slam, slam + 5], [0, 1], { ...clamp, easing: easeOut });
  return (
    <AbsoluteFill>
      <AbsoluteFill
        style={{ scale: String(zoom), filter: `grayscale(${grey}) brightness(${1 - 0.35 * grey})` }}
      >
        <Freeze frame={LOST_FREEZE} active={(f) => f >= LOST_FREEZE}>
          <LostWorld portrait={portrait} fps={fps} />
        </Freeze>
      </AbsoluteFill>
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: portrait ? 1340 : 800,
          textAlign: 'center',
          fontFamily: 'Geist',
          fontWeight: 900,
          fontSize: portrait ? 170 : 160,
          letterSpacing: '-0.045em',
          color: T.text,
          textShadow: '0 10px 40px rgba(0,0,0,.9)',
          opacity: t,
          scale: String(1.5 - 0.5 * t),
        }}
      >
        Lost. Again.
      </div>
    </AbsoluteFill>
  );
}

function LostWorld({ portrait, fps }: { portrait: boolean; fps: number }) {
  const frame = useCurrentFrame();
  const t = spring({ frame, fps, config: SPRING });
  return (
    <AbsoluteFill>
      <ChaseWorld
        portrait={portrait}
        frame={180 + frame}
        dim={0.6}
        keys={[
          { at: -30, pose: 'stressed' },
          { at: 2, pose: 'headInHands' },
        ]}
      />
      <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,.35)' }} />
      <div
        style={{
          position: 'absolute',
          left: portrait ? 90 : 1060,
          top: portrait ? 940 : 330,
          width: portrait ? 900 : 760,
          translate: `${(1 - t) * 300}px 0`,
          opacity: Math.min(1, t * 2),
          fontFamily: 'Geist',
        }}
      >
        <div style={{ fontSize: portrait ? 30 : 26, fontWeight: 700, color: T.text2, marginBottom: 12 }}>
          Customer · RFQ Jebel Ali → Hamburg
        </div>
        <div
          style={{
            background: '#1f2c27',
            border: `1px solid ${T.line2}`,
            color: T.text,
            fontSize: portrait ? 52 : 46,
            fontWeight: 600,
            lineHeight: 1.2,
            padding: portrait ? '30px 36px' : '26px 32px',
            borderRadius: 28,
            borderTopLeftRadius: 6,
            boxShadow: '0 30px 80px -20px rgba(0,0,0,.9)',
          }}
        >
          We went with another forwarder. Thanks anyway.
        </div>
      </div>
    </AbsoluteFill>
  );
}

const lostCues = (): Cue[] => [
  { at: 0, sound: 'ping', volume: 0.35 },
  { at: LOST_FREEZE - 4, sound: 'scratch', volume: 0.55 },
];

export const CHAOS: Record<'calm' | 'flood' | 'chase' | 'lost', SceneDef> = {
  calm: { Component: Calm, exit: 'cut' },
  flood: { Component: Flood, cues: floodCues },
  chase: { Component: Chase, cues: chaseCues, enter: 'whip' },
  lost: { Component: Lost, cues: lostCues },
};
