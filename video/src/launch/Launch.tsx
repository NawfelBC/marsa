import { AbsoluteFill, Audio, interpolate, Sequence, staticFile, useVideoConfig } from 'remotion';
import { Captions } from './Captions';
import { OVERLAP, Shell } from './motion';
import { Rail } from './Rail';
import { BRAND } from './scenes/brand';
import { CHAOS } from './scenes/chaos';
import { CREW } from './scenes/crew';
import type { SceneDef } from './scenes/types';
import { T } from './theme';
import { LAUNCH, LAUNCH_FRAMES, launchScene, type LaunchSceneId } from './timing';

// The launch video: a pricing desk drowning in quote requests, Marsa arrives, and one job goes through
// every stage (README › Launch video). Scene lengths come from the voice (timing.ts).

export interface LaunchProps extends Record<string, unknown> {
  /** Whether public/music-launch.mp3 exists (scripts/launch-render.mjs checks). */
  music: boolean;
}

const SCENES: Record<LaunchSceneId, SceneDef> = { ...CHAOS, ...BRAND, ...CREW };

// The mix: the voice on top, music ducked under it, effects one per moment. The render normalises to −14 LUFS.
const MUSIC = { full: 0.4, under: 0.12 };
const VO_SPANS = LAUNCH.flatMap((s) =>
  s.vo?.generated
    ? [[s.from + s.voFrom, s.from + s.voFrom + Math.round((s.vo.durationMs / 1000) * 30)] as const]
    : [],
);

function musicVolume(f: number): number {
  // Duck 4 frames before each line and come back up over 8 frames after it.
  const under = VO_SPANS.reduce(
    (m, [a, b]) =>
      Math.max(
        m,
        interpolate(f, [a - 4, a, b, b + 8], [0, 1, 1, 0], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        }),
      ),
    0,
  );
  const fadeOut = interpolate(f, [LAUNCH_FRAMES - 30, LAUNCH_FRAMES - 2], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  return (MUSIC.full + (MUSIC.under - MUSIC.full) * under) * fadeOut;
}

export function Launch({ music }: LaunchProps) {
  const { width, height } = useVideoConfig();
  const portrait = height > width;
  const rail = launchScene('rail');
  const end = launchScene('end');
  return (
    <AbsoluteFill style={{ background: T.bg, fontFamily: 'Geist' }}>
      {LAUNCH.map((scene, i) => {
        const def = SCENES[scene.id];
        const next = LAUNCH[i + 1];
        const nextDef = next ? SCENES[next.id] : undefined;
        // The outgoing scene stays on for the incoming one's entrance (and its own exit).
        const tail =
          next && (nextDef?.enter ?? 'cut') !== 'cut'
            ? OVERLAP
            : def.exit && def.exit !== 'cut'
              ? OVERLAP
              : 0;
        return (
          <Sequence key={scene.id} from={scene.from} durationInFrames={scene.duration + tail} name={scene.id}>
            <Shell duration={scene.duration} portrait={portrait} enter={def.enter} exit={def.exit}>
              <def.Component scene={scene} portrait={portrait} />
            </Shell>
            {scene.vo && !scene.noCaptions ? (
              <Sequence durationInFrames={scene.duration} name="captions">
                <Captions words={scene.vo.words} from={scene.voFrom} />
              </Sequence>
            ) : null}
            {scene.vo?.generated ? (
              <Sequence from={scene.voFrom} name={`vo ${scene.vo.id}`}>
                <Audio src={staticFile(`vo/${scene.vo.id}.mp3`)} />
              </Sequence>
            ) : null}
          </Sequence>
        );
      })}
      <Sequence from={rail.from} durationInFrames={end.from - rail.from} name="rail">
        <Rail offset={rail.from} />
      </Sequence>
      {music ? <Audio src={staticFile('music-launch.mp3')} volume={musicVolume} name="music" /> : null}
      {LAUNCH.flatMap((scene) =>
        (SCENES[scene.id].cues?.(scene) ?? []).map((cue, k) => (
          <Sequence
            key={`${scene.id}-${k}`}
            from={Math.max(0, scene.from + cue.at)}
            durationInFrames={60}
            name={`sfx ${cue.sound}`}
          >
            <Audio src={staticFile(`sfx/${cue.sound}.wav`)} volume={cue.volume ?? 0.4} />
          </Sequence>
        )),
      )}
    </AbsoluteFill>
  );
}
