import type { FC } from 'react';
import type { Transition } from '../motion';
import type { LaunchScene } from '../timing';

export type Sfx =
  'ping' | 'typing' | 'buzz' | 'scratch' | 'riser' | 'impact' | 'whoosh' | 'click' | 'chime' | 'tick';

/** A sound effect at scene frame `at` (may be negative: a riser that starts in the scene before). */
export interface Cue {
  at: number;
  sound: Sfx;
  volume?: number;
}

export interface SceneProps {
  scene: LaunchScene;
  portrait: boolean;
}

export interface SceneDef {
  Component: FC<SceneProps>;
  /** One per meaningful moment, never constant (README › Sound). */
  cues?: (scene: LaunchScene) => Cue[];
  enter?: Transition;
  exit?: Transition;
}

/** The scene frame a voice word starts (the line's `index`-th word). */
export function wordFrame(scene: LaunchScene, index: number): number {
  const w = scene.vo?.words[index];
  return w ? scene.voFrom + Math.round((w.startMs / 1000) * 30) : scene.voFrom;
}

/** Snaps a frame to the nearest beat of the whole video (cuts and slams land on the music). */
export function onBeat(scene: LaunchScene, frame: number): number {
  return Math.round((scene.from + frame) / 15) * 15 - scene.from;
}
