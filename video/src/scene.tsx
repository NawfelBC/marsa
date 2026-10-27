import { createContext, useContext, type ReactNode } from 'react';
import { AbsoluteFill, Easing, interpolate, useCurrentFrame } from 'remotion';
import type { Format } from './shots';

/** The running scene: its length (useVideoConfig would give the whole video's) and the output format. */
const SceneContext = createContext<{ duration: number; format: Format }>({
  duration: 1,
  format: 'landscape',
});

export const useScene = () => useContext(SceneContext);

/** A scene that fades in over the one before it (the cut lands on its first frame). */
export function Scene({
  duration,
  format,
  fadeIn,
  children,
}: {
  duration: number;
  format: Format;
  fadeIn: number;
  children: ReactNode;
}) {
  const frame = useCurrentFrame();
  const opacity =
    fadeIn === 0
      ? 1
      : interpolate(frame, [0, fadeIn], [0, 1], {
          extrapolateRight: 'clamp',
          easing: Easing.inOut(Easing.quad),
        });
  return (
    <SceneContext.Provider value={{ duration, format }}>
      <AbsoluteFill style={{ opacity }}>{children}</AbsoluteFill>
    </SceneContext.Provider>
  );
}
