import { AbsoluteFill, Audio, Sequence, staticFile } from 'remotion';
import { Captions } from './Captions';
import { Rail } from './Rail';
import { SkeletonScene } from './skeleton';
import { T } from './theme';
import { LAUNCH, launchScene } from './timing';

// The launch video: a pricing desk drowning in quote requests, Marsa arrives, and one job goes through
// every stage (README › Launch video). Scene lengths come from the voice (timing.ts).

export interface LaunchProps extends Record<string, unknown> {
  /** Whether public/music-launch.mp3 exists (scripts/render.mjs checks). */
  music: boolean;
}

export function Launch(_: LaunchProps) {
  const rail = launchScene('rail');
  const end = launchScene('end');
  return (
    <AbsoluteFill style={{ background: T.bg, fontFamily: 'Geist' }}>
      {LAUNCH.map((scene) => (
        <Sequence key={scene.id} from={scene.from} durationInFrames={scene.duration} name={scene.id}>
          <SkeletonScene id={scene.id} />
          {scene.vo && !scene.noCaptions ? <Captions words={scene.vo.words} from={scene.voFrom} /> : null}
          {scene.vo?.generated ? (
            <Sequence from={scene.voFrom} name={`vo ${scene.vo.id}`}>
              <Audio src={staticFile(`vo/${scene.vo.id}.mp3`)} />
            </Sequence>
          ) : null}
        </Sequence>
      ))}
      <Sequence from={rail.from} durationInFrames={end.from - rail.from} name="rail">
        <Rail offset={rail.from} />
      </Sequence>
    </AbsoluteFill>
  );
}
