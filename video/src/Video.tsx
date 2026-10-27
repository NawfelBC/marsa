import { AbsoluteFill, Audio, interpolate, Sequence, staticFile, useVideoConfig } from 'remotion';
import { Scene } from './scene';
import { CUES, SCENE_COMPONENTS } from './scenes';
import { CROSSFADE, FPS, MUSIC_OFFSET_S, TIMELINE, TOTAL_FRAMES } from './timeline';

export interface DemoProps extends Record<string, unknown> {
  /** Whether public/music.mp3 exists (scripts/render.mjs checks); the video works without it. */
  music: boolean;
}

// The mix (README › Sound): music under everything, effects quiet; render.mjs normalises to −14 LUFS.
const VOLUME = { music: 0.6, whoosh: 0.18, click: 0.45, chime: 0.3 };

export function Demo({ music }: DemoProps) {
  const { width, height } = useVideoConfig();
  const format = height > width ? 'portrait' : 'landscape';
  const titleEnd = TIMELINE[0]!.duration;
  const endStart = TIMELINE[TIMELINE.length - 1]!.from;
  return (
    <AbsoluteFill style={{ background: 'var(--bg)', fontFamily: 'Manrope' }}>
      {TIMELINE.map((scene, i) => {
        const Component = SCENE_COMPONENTS[scene.id];
        const last = i === TIMELINE.length - 1;
        const duration = scene.duration + (last ? 0 : CROSSFADE);
        return (
          <Sequence key={scene.id} from={scene.from} durationInFrames={duration} name={scene.id}>
            <Scene duration={duration} format={format} fadeIn={i === 0 ? 0 : CROSSFADE}>
              <Component />
            </Scene>
          </Sequence>
        );
      })}
      {music ? (
        <Audio
          src={staticFile('music.mp3')}
          startFrom={Math.round(MUSIC_OFFSET_S * FPS)}
          volume={(f) =>
            VOLUME.music *
            interpolate(f, [0, titleEnd, endStart, TOTAL_FRAMES - 4], [0, 1, 1, 0], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
            })
          }
        />
      ) : null}
      {TIMELINE.flatMap((scene) =>
        (CUES[scene.id] ?? []).map((cue) => (
          <Sequence
            key={`${scene.id}-${cue.at}-${cue.sound}`}
            from={Math.max(0, scene.from + cue.at - (cue.sound === 'whoosh' ? 6 : 0))}
            durationInFrames={FPS * 2}
          >
            <Audio src={staticFile(`sfx/${cue.sound}.wav`)} volume={VOLUME[cue.sound]} />
          </Sequence>
        )),
      )}
    </AbsoluteFill>
  );
}
