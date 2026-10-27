import type { ReactNode } from 'react';
import {
  AbsoluteFill,
  Easing,
  Img,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { safeFraction } from './layout';
import { useScene } from './scene';
import type { Box, Shot } from './shots';

/** Where the camera looks from frame `at`: it eases there over `move` frames, then holds. */
export interface CameraKey {
  at: number;
  target: Box;
  /** Breathing room around the target, in CSS pixels. */
  pad?: number;
  /** Where the target sits vertically in the frame (0 top … 1 bottom); 0.5 centres it. */
  anchorY?: number;
}

interface View {
  cx: number;
  cy: number;
  scale: number;
}

const ease = Easing.inOut(Easing.cubic);
const MOVE = 22;

/** `safeH`: the height, from the top of the view, that the caption and role chip leave clear. */
function viewFor(key: CameraKey, shot: Shot, width: number, height: number, safeH: number): View {
  const pad = key.pad ?? 24;
  const fit = Math.min(width / (key.target.w + pad * 2), safeH / (key.target.h + pad * 2));
  // Never leave empty space beside the page, and never upscale past the capture's own pixels.
  const cover = width / shot.width;
  const scale = Math.max(cover, Math.min(fit, shot.dpr));
  const halfW = width / scale / 2;
  const halfH = height / scale / 2;
  const screenY = safeH * (key.anchorY ?? 0.5);
  const cx = key.target.x + key.target.w / 2;
  const cy = key.target.y + key.target.h / 2 + (height / 2 - screenY) / scale;
  // The camera may look past the page's bottom edge (the page background is --bg too), so the last
  // rows of a page can rise above the caption.
  const maxCy = shot.height - halfH + (height - safeH) / scale;
  return {
    scale,
    cx: Math.min(Math.max(cx, halfW), shot.width - halfW),
    cy: Math.min(Math.max(cy, halfH), Math.max(halfH, maxCy)),
  };
}

function currentView(
  frame: number,
  keys: CameraKey[],
  shot: Shot,
  width: number,
  height: number,
  safeH: number,
): View {
  const views = keys.map((k) => viewFor(k, shot, width, height, safeH));
  let view = views[0]!;
  for (let i = 1; i < keys.length; i++) {
    const k = keys[i]!;
    if (frame < k.at) break;
    const t = ease(Math.min(1, (frame - k.at) / MOVE));
    const to = views[i]!;
    view = {
      cx: view.cx + (to.cx - view.cx) * t,
      cy: view.cy + (to.cy - view.cy) * t,
      // Interpolate zoom geometrically so zooming in and out feel equally fast.
      scale: view.scale * Math.pow(to.scale / view.scale, t),
    };
  }
  return view;
}

export interface Projector {
  /** A box in page CSS pixels → the same box in output pixels at the current frame. */
  (b: Box): Box;
  scale: number;
}

/**
 * A screenshot seen through a slowly moving camera. `overlay` draws in output pixels (rings, cursor)
 * through the projector; `inner` draws in page CSS pixels and moves with the page.
 */
export function ShotView({
  shot,
  keys,
  drift = 0.02,
  inner,
  overlay,
  frame: region,
}: {
  shot: Shot;
  keys: CameraKey[];
  drift?: number;
  inner?: ReactNode;
  overlay?: (project: Projector) => ReactNode;
  /** Show the page in this part of the output (a phone-sized column) instead of full frame. */
  frame?: Box;
}) {
  const frame = useCurrentFrame();
  const video = useVideoConfig();
  const { duration } = useScene();
  const area = region ?? { x: 0, y: 0, w: video.width, h: video.height };
  const safeH = Math.min(area.h, video.height * safeFraction(video.width, video.height) - area.y);
  const view = currentView(frame, keys, shot, area.w, area.h, safeH);
  // A slow push-in keeps holds alive without anyone noticing a move.
  const scale =
    view.scale * (1 + drift * interpolate(frame, [0, duration], [0, 1], { extrapolateRight: 'clamp' }));
  const tx = area.w / 2 - view.cx * scale;
  const ty = area.h / 2 - view.cy * scale;
  const project = ((b: Box) => ({
    x: area.x + b.x * scale + tx,
    y: area.y + b.y * scale + ty,
    w: b.w * scale,
    h: b.h * scale,
  })) as Projector;
  project.scale = scale;

  return (
    <AbsoluteFill style={{ background: 'var(--bg)' }}>
      <div
        style={{
          position: 'absolute',
          left: area.x,
          top: area.y,
          width: area.w,
          height: area.h,
          overflow: 'hidden',
          ...(region
            ? { borderRadius: 40, border: '1px solid var(--line-2)', boxShadow: 'var(--shadow)' }
            : {}),
        }}
      >
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: shot.width,
            height: shot.height,
            transformOrigin: '0 0',
            transform: `translate(${tx}px, ${ty}px) scale(${scale})`,
          }}
        >
          <Img
            src={staticFile(`screens/${shot.file}`)}
            style={{ width: shot.width, height: shot.height, display: 'block' }}
          />
          {inner}
        </div>
      </div>
      {overlay?.(project)}
    </AbsoluteFill>
  );
}

/** A piece of the screenshot, cut out at `b`, for revealing rows one by one (inside `inner`). */
export function ShotPiece({ shot, b, style }: { shot: Shot; b: Box; style?: React.CSSProperties }) {
  return (
    <div
      style={{
        position: 'absolute',
        left: b.x,
        top: b.y,
        width: b.w,
        height: b.h,
        overflow: 'hidden',
        ...style,
      }}
    >
      <Img
        src={staticFile(`screens/${shot.file}`)}
        style={{
          position: 'absolute',
          left: -b.x,
          top: -b.y,
          width: shot.width,
          height: shot.height,
          maxWidth: 'none',
        }}
      />
    </div>
  );
}
