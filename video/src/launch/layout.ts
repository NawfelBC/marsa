// Where things go in each format. At 9:16 the layout reflows rather than shrinking the 16:9 frame: the
// rail is a thin strip under the top safe area, the character above, the UI below, and the captions in
// the lower middle, clear of the bottom 20% where WhatsApp and Reels draw their own controls.
import type { Box } from '../shots';

export interface LaunchLayout {
  portrait: boolean;
  width: number;
  height: number;
  /** The compact rail (HUD). */
  rail: Box;
  /** The character and his desk. */
  stage: Box;
  /** A screen, a badge, a diagram. */
  ui: Box;
  caption: { centerY: number; fontSize: number; maxW: number };
}

export function launchLayout(width: number, height: number): LaunchLayout {
  if (height > width) {
    return {
      portrait: true,
      width,
      height,
      rail: { x: 48, y: 128, w: width - 96, h: 92 },
      stage: { x: 0, y: 250, w: width, h: 600 },
      ui: { x: 48, y: 860, w: width - 96, h: 480 },
      caption: { centerY: 1430, fontSize: 70, maxW: width - 120 },
    };
  }
  return {
    portrait: false,
    width,
    height,
    rail: { x: 330, y: 24, w: width - 660, h: 96 },
    stage: { x: 160, y: 140, w: width - 320, h: 740 },
    ui: { x: 160, y: 150, w: width - 320, h: 720 },
    caption: { centerY: 960, fontSize: 58, maxW: 1500 },
  };
}
