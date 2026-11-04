import type { ReactNode } from 'react';
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import { RoleBadge, type Role } from './Badge';
import { Character, SCREEN, type PoseKey } from './Character';
import { launchLayout } from './layout';
import { BreakwaterDraw } from './Logo';
import { Placeholder } from './Placeholder';
import { C, T } from './theme';
import type { LaunchSceneId } from './timing';

// The storyboard skeleton: every scene blocked out with its real building blocks (character, logo, badges,
// rail) and a labelled placeholder where a screen or diagram is still to be built. Each scene is replaced
// by its finished version in scenes/ as it is built; the label in the corner says which is which.

const STORY: Record<LaunchSceneId, { n: number; title: string }> = {
  calm: { n: 1, title: 'Calm before' },
  flood: { n: 2, title: 'The flood' },
  chase: { n: 3, title: 'The chase' },
  lost: { n: 4, title: 'Lost' },
  turn: { n: 5, title: 'The turn' },
  rail: { n: 6, title: 'Rail' },
  rfq: { n: 7, title: 'RFQ read' },
  rates: { n: 8, title: 'Rate requests' },
  compare: { n: 9, title: 'Compare' },
  quote: { n: 10, title: 'Quote' },
  won: { n: 11, title: 'Won' },
  docs: { n: 12, title: 'Documents' },
  bills: { n: 14, title: 'Get paid' },
  brief: { n: 15, title: 'Brief' },
  trust: { n: 16, title: 'Trust' },
  end: { n: 17, title: 'End card' },
};

function Tag({ id }: { id: LaunchSceneId }) {
  const { n, title } = STORY[id];
  const { height, width } = useVideoConfig();
  const portrait = height > width;
  return (
    <div
      style={{
        position: 'absolute',
        left: 24,
        bottom: portrait ? 24 : 18,
        fontFamily: 'ui-monospace, Menlo, monospace',
        fontSize: portrait ? 26 : 20,
        color: T.muted,
        background: 'rgba(0,0,0,.5)',
        padding: '6px 12px',
        borderRadius: 8,
      }}
    >
      SKELETON · {String(n).padStart(2, '0')} {title}
    </div>
  );
}

function Stage({ keys, ...rest }: { keys: PoseKey[] } & Omit<Parameters<typeof Character>[0], 'keys'>) {
  const { width, height } = useVideoConfig();
  const { stage } = launchLayout(width, height);
  return (
    <div style={{ position: 'absolute', left: stage.x, top: stage.y, width: stage.w, height: stage.h }}>
      <Character keys={keys} {...rest} />
    </div>
  );
}

function Ui({ children }: { children: ReactNode }) {
  const { width, height } = useVideoConfig();
  const { ui } = launchLayout(width, height);
  return <div style={{ position: 'absolute', left: ui.x, top: ui.y, width: ui.w, height: ui.h }}>{children}</div>;
}

function Crew({ roles, screen, from = 6 }: { roles: Role[]; screen: string; from?: number }) {
  const { width, height } = useVideoConfig();
  const portrait = height > width;
  return (
    <Ui>
      <div style={{ position: 'absolute', left: 0, right: 0, top: portrait ? -560 : 0, display: 'flex', justifyContent: 'center', gap: 24 }}>
        {roles.map((r, i) => (
          <RoleBadge key={r} role={r} size={portrait ? 70 : 54} from={from + i * 20} />
        ))}
      </div>
      <Placeholder label={screen} style={{ left: 0, right: 0, top: portrait ? 0 : 110, bottom: 0, fontSize: portrait ? 34 : 30 }} />
    </Ui>
  );
}

function Slam({ words, every }: { words: string[]; every: number }) {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const i = Math.min(words.length - 1, Math.floor(frame / every));
  const local = frame - i * every;
  const s = interpolate(local, [0, 4], [1.6, 1], { extrapolateRight: 'clamp' });
  return (
    <div
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        top: height > width ? 1250 : 700,
        textAlign: 'center',
        fontFamily: 'Geist',
        fontWeight: 900,
        fontSize: height > width ? 180 : 150,
        letterSpacing: '-0.04em',
        color: words[i] === 'URGENT' ? C.alarm : T.text,
        scale: String(s),
      }}
    >
      {words[i]}
    </div>
  );
}

function Big({ children, top }: { children: ReactNode; top: number }) {
  return (
    <div style={{ position: 'absolute', left: 0, right: 0, top, textAlign: 'center', fontFamily: 'Geist', fontWeight: 800, letterSpacing: '-0.035em', color: T.text }}>
      {children}
    </div>
  );
}

function Inbox({ count }: { count: number }) {
  return (
    <g>
      <rect x={16} y={16} width={SCREEN.w - 32} height={22} rx={6} style={{ fill: T.line }} />
      <text x={28} y={33} style={{ fill: T.text2, fontFamily: 'Geist', fontWeight: 600, fontSize: 14 }}>
        Inbox
      </text>
      <rect x={SCREEN.w - 74} y={18} width={44} height={18} rx={9} style={{ fill: count ? C.alarm : T.line2 }} />
      <text x={SCREEN.w - 52} y={32} textAnchor="middle" style={{ fill: T.text, fontFamily: 'Geist', fontWeight: 700, fontSize: 13 }}>
        {count}
      </text>
    </g>
  );
}

export function SkeletonScene({ id }: { id: LaunchSceneId }) {
  const { width, height } = useVideoConfig();
  const portrait = height > width;
  const body = (() => {
    switch (id) {
      case 'calm':
        return <Stage keys={[{ at: 0, pose: 'calm' }, { at: 30, pose: 'sip' }]} screen={<Inbox count={0} />} />;
      case 'flood':
        return (
          <>
            <Stage keys={[{ at: 0, pose: 'type' }, { at: 60, pose: 'stressed' }]} buzz screen={<Inbox count={47} />} cups={2} />
            <Slam words={['RFQ', 'URGENT', 'RFQ']} every={24} />
          </>
        );
      case 'chase':
        return (
          <>
            <Stage keys={[{ at: 0, pose: 'stressed' }]} buzz stickies={8} cups={4} screen={<Inbox count={128} />} />
            <Ui>
              <Placeholder label="DIAGRAM: 5 supplier chats, 'No reply'" style={{ inset: portrait ? '40px 0 0 0' : '0 0 0 55%', fontSize: 26 }} />
            </Ui>
          </>
        );
      case 'lost':
        return (
          <AbsoluteFill style={{ filter: 'grayscale(0.85)' }}>
            <Stage keys={[{ at: 0, pose: 'headInHands' }]} stickies={10} cups={5} />
            <Big top={portrait ? 1180 : 760}>
              <span style={{ fontSize: portrait ? 150 : 120 }}>Lost. Again.</span>
            </Big>
          </AbsoluteFill>
        );
      case 'turn':
        return (
          <AbsoluteFill style={{ display: 'grid', placeItems: 'center' }}>
            <div style={{ display: 'grid', justifyItems: 'center', gap: 40, marginTop: portrait ? -200 : -80 }}>
              <BreakwaterDraw size={portrait ? 150 : 140} from={15} />
            </div>
          </AbsoluteFill>
        );
      case 'rail':
        return null;
      case 'rfq':
        return <Crew roles={['pricing']} screen="quote with extracted fields (DG RFQ)" />;
      case 'rates':
        return <Crew roles={['procurement']} screen="batch approval of rate requests" />;
      case 'compare':
        return <Crew roles={['procurement']} screen="procurement comparison" />;
      case 'quote':
        return (
          <>
            <Crew roles={['pricing']} screen="draft quote with margin" />
          </>
        );
      case 'won':
        return <Crew roles={[]} screen="'OK, go ahead.' → Won → shipment page" />;
      case 'docs':
        return <Crew roles={['documentation']} screen="document check, weight mismatch (KCS-10342)" />;
      case 'bills':
        return <Crew roles={['payables', 'cost']} screen="supplier invoice INV-20931 + cost check" />;
      case 'brief':
        return <Crew roles={['chief']} screen="morning brief on the owner's phone" />;
      case 'trust':
        return <Stage keys={[{ at: 0, pose: 'approve' }, { at: 50, pose: 'relieved' }]} clickAt={30} />;
      case 'end':
        return (
          <AbsoluteFill style={{ display: 'grid', placeItems: 'center' }}>
            <div style={{ display: 'grid', justifyItems: 'center', gap: 36 }}>
              <BreakwaterDraw size={portrait ? 130 : 110} />
              <div style={{ fontFamily: 'Geist', fontSize: portrait ? 56 : 46, fontWeight: 600, color: T.text }}>usemarsa.com</div>
              <div style={{ fontFamily: 'Geist', fontSize: portrait ? 44 : 36, color: T.text2 }}>+971 55 807 7451</div>
              <div
                style={{
                  marginTop: 12,
                  fontFamily: 'Geist',
                  fontSize: portrait ? 46 : 38,
                  fontWeight: 600,
                  color: 'var(--on-accent)',
                  background: T.accent,
                  padding: '18px 40px',
                  borderRadius: 999,
                }}
              >
                Book a 20-minute demo
              </div>
            </div>
          </AbsoluteFill>
        );
    }
  })();
  return (
    <AbsoluteFill>
      {body}
      <Tag id={id} />
    </AbsoluteFill>
  );
}
