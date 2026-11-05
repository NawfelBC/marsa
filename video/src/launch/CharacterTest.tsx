import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { Character, SCREEN, type PoseName } from './Character';
import { T } from './theme';

// Test compositions for the character (README › Launch video): every pose side by side, and one take that
// springs through them all in story order.

const ALL: PoseName[] = ['calm', 'sip', 'type', 'stressed', 'headInHands', 'relieved', 'approve'];

export const FLOW: Array<{ at: number; pose: PoseName }> = [
  { at: 0, pose: 'calm' },
  { at: 30, pose: 'sip' },
  { at: 70, pose: 'calm' },
  { at: 95, pose: 'type' },
  { at: 160, pose: 'stressed' },
  { at: 230, pose: 'headInHands' },
  { at: 290, pose: 'relieved' },
  { at: 350, pose: 'approve' },
];

export function CharacterPoses() {
  return (
    <AbsoluteFill
      style={{
        background: T.bg,
        fontFamily: 'Geist',
        padding: 40,
        display: 'grid',
        gridTemplateColumns: 'repeat(4, 1fr)',
        gap: 24,
      }}
    >
      {ALL.map((pose) => (
        <div
          key={pose}
          style={{
            position: 'relative',
            border: `1px solid ${T.line}`,
            borderRadius: 16,
            overflow: 'hidden',
            background: T.surface,
          }}
        >
          <div style={{ position: 'absolute', inset: '0 0 40px 0' }}>
            <Character
              keys={[{ at: -999, pose }]}
              buzz={pose === 'stressed'}
              stickies={pose === 'headInHands' ? 5 : 0}
              cups={pose === 'headInHands' ? 4 : 1}
            />
          </div>
          <div
            style={{
              position: 'absolute',
              left: 20,
              bottom: 12,
              color: T.text2,
              fontSize: 24,
              fontWeight: 600,
            }}
          >
            {pose}
          </div>
        </div>
      ))}
    </AbsoluteFill>
  );
}

export function CharacterFlow() {
  const frame = useCurrentFrame();
  const current = [...FLOW].reverse().find((k) => k.at <= frame)!;
  return (
    <AbsoluteFill style={{ background: T.bg, fontFamily: 'Geist' }}>
      <div style={{ position: 'absolute', inset: '60px 260px 100px 260px' }}>
        <Character
          keys={FLOW}
          buzz={current.pose === 'stressed'}
          clickAt={385}
          screen={<rect x={20} y={20} width={SCREEN.w - 40} height={14} rx={7} style={{ fill: T.line2 }} />}
        />
      </div>
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 40,
          textAlign: 'center',
          color: T.muted,
          fontSize: 32,
          fontWeight: 600,
        }}
      >
        {current.pose}
      </div>
    </AbsoluteFill>
  );
}
