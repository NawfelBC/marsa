import { Composition, Folder } from 'remotion';
import '../../packages/ui/styles/marsa.css';
import { loadFonts } from './fonts';
import { FPS, TOTAL_FRAMES } from './timeline';
import { Demo, type DemoProps } from './Video';
import { CharacterFlow, CharacterPoses } from './launch/CharacterTest';
import { Launch, type LaunchProps } from './launch/Launch';
import { LAUNCH_FRAMES } from './launch/timing';

loadFonts();

const defaults: DemoProps = { music: false };
const launchDefaults: LaunchProps = { music: false };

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
      <Folder name="Launch">
        <Composition
          id="Launch16x9"
          component={Launch}
          durationInFrames={LAUNCH_FRAMES}
          fps={FPS}
          width={1920}
          height={1080}
          defaultProps={launchDefaults}
        />
        <Composition
          id="Launch9x16"
          component={Launch}
          durationInFrames={LAUNCH_FRAMES}
          fps={FPS}
          width={1080}
          height={1920}
          defaultProps={launchDefaults}
        />
        <Composition
          id="LaunchCharacterPoses"
          component={CharacterPoses}
          durationInFrames={90}
          fps={FPS}
          width={1920}
          height={1080}
        />
        <Composition
          id="LaunchCharacterFlow"
          component={CharacterFlow}
          durationInFrames={420}
          fps={FPS}
          width={1920}
          height={1080}
        />
      </Folder>
    </>
  );
}
