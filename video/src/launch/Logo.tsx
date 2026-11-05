import { Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { T } from './theme';

// The Breakwater mark (packages/ui/src/logo.tsx: same geometry, never rotated or recoloured), drawn in:
// first the sea wall, then the ship (the accent dot) drops inside.

const WALL = 'M28.45 36.22A13 13 0 1 1 37 24';

/** `wordAt`: the frame (of the parent) the wordmark slides in; by default just after the dot. */
export function BreakwaterDraw({
  size,
  from = 0,
  word = true,
  wordAt,
}: {
  size: number;
  from?: number;
  word?: boolean;
  wordAt?: number;
}) {
  const frame = useCurrentFrame() - from;
  const { fps } = useVideoConfig();
  const wall = interpolate(frame, [0, 22], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.bezier(0.65, 0, 0.35, 1),
  });
  const dot = spring({ frame: frame - 20, fps, config: { damping: 9, stiffness: 180, mass: 0.6 } });
  const text = spring({
    frame: frame - (wordAt === undefined ? 30 : wordAt - from),
    fps,
    config: { damping: 200 },
  });
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: size * 0.27 }}>
      <svg width={size} height={size} viewBox="0 0 48 48" fill="none">
        <path
          d={WALL}
          pathLength={1}
          strokeDasharray="1 1"
          strokeDashoffset={1 - wall}
          style={{ stroke: T.text }}
          strokeWidth={5}
          strokeLinecap="round"
        />
        <circle cx={24} cy={24} r={4 * Math.max(0, dot)} style={{ fill: T.accent }} />
      </svg>
      {word ? (
        <span
          style={{
            fontFamily: 'Geist',
            fontWeight: 600,
            fontSize: size,
            letterSpacing: '-0.05em',
            color: T.text,
            opacity: text,
            translate: `${(1 - text) * -size * 0.2}px -0.09em`,
            lineHeight: 1,
          }}
        >
          marsa
        </span>
      ) : null}
    </div>
  );
}

/** The mark alone, drawn (for a chip). */
export function LogoMark({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none">
      <path d={WALL} style={{ stroke: T.text }} strokeWidth={5} strokeLinecap="round" />
      <circle cx={24} cy={24} r={4} style={{ fill: T.accent }} />
    </svg>
  );
}
