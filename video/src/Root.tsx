import { Composition } from 'remotion';
import '../../packages/ui/styles/marsa.css';
import { loadFonts } from './fonts';
import { FPS, TOTAL_FRAMES } from './timeline';
import { Demo, type DemoProps } from './Video';

loadFonts();

const defaults: DemoProps = { music: false };

export function Root() {
  return (
    <>
      <Composition
        id="Demo16x9"
        component={Demo}
        durationInFrames={TOTAL_FRAMES}
        fps={FPS}
        width={1920}
        height={1080}
        defaultProps={defaults}
      />
      <Composition
        id="Demo9x16"
        component={Demo}
        durationInFrames={TOTAL_FRAMES}
        fps={FPS}
        width={1080}
        height={1920}
        defaultProps={defaults}
      />
    </>
  );
}
