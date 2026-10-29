// The landing hero globe's drawing loop (design/FEATURES-WOW.md §11): one 2D canvas, orthographic
// projection, land as dots, Jebel Ali as a pulsing hub, dotted great-circle lanes raised above the
// surface (planes higher than ships), and small ships and planes moving along them. Decoration only: the
// lanes are the kinds of routes Gulf forwarders run, not data.
//
// Loaded lazily by hero-globe.tsx after the page has painted, so none of this is on the LCP path. It
// draws only while the globe is on screen and the tab is visible; with prefers-reduced-motion it draws
// one still frame centred on the Gulf, without markers, and never loops.
import {
  angularDistance,
  greatCircle,
  interpolate,
  orthographic,
  portCoordinates,
  projectInto,
  type GlobePosition,
  type GlobeView,
  type LonLat,
} from '@marsa/core/geo';

export type GlobeState = 'idle' | 'running' | 'paused' | 'still';

interface Lane {
  readonly from: string;
  readonly to: string;
  readonly mode: 'sea' | 'air';
  /** Seconds for one marker trip. */
  readonly period: number;
  /** Seconds into the trip at time 0, so markers do not all start together. */
  readonly offset: number;
}

const HUB = 'AEJEA';
// The design's lanes, trip times and offsets (design/screens/Landing.dc.html, .gm animations).
const LANES: readonly Lane[] = [
  { from: 'CNNGB', to: HUB, mode: 'sea', period: 26, offset: 0 },
  { from: HUB, to: 'NLRTM', mode: 'sea', period: 30, offset: 26.3 },
  { from: 'BRSSZ', to: HUB, mode: 'sea', period: 34, offset: 26.6 },
  { from: HUB, to: 'KEMBA', mode: 'sea', period: 18, offset: 6.9 },
  { from: 'SGSIN', to: HUB, mode: 'sea', period: 22, offset: 7.2 },
  { from: HUB, to: 'INMUN', mode: 'sea', period: 12, offset: 5.5 },
  { from: HUB, to: 'DEFRA', mode: 'air', period: 11, offset: 10.8 },
  { from: 'CNSZX', to: HUB, mode: 'air', period: 10, offset: 4.1 },
  { from: 'USJFK', to: HUB, mode: 'air', period: 14, offset: 12.4 },
  { from: HUB, to: 'KZALA', mode: 'air', period: 9, offset: 2.7 },
];

/** One full turn, as in the design. */
const TURN_SECONDS = 140;
/** The design's view: tilted 8° toward the north, starting over India and turning east to west. */
const TILT = 8;
const START_LON = 80;
/** The reduced-motion frame: the Gulf in the middle. */
const STILL_LON = 55;
/** The globe's radius is half its CSS box; the canvas is larger so raised lanes fit (hero-globe CSS). */
const CANVAS_SCALE = 1.24;
const FRAME_MS = 1000 / 30;
/** Markers and lanes sit just above the land dots. */
const BASE_ALTITUDE = 0.01;
const ARC_DOT_DEGREES = 1.6;
const FADE = 0.0625;
const HUB_PULSE_SECONDS = 2.4;
const MAX_DPR = 2;
/** Dot radii (CSS px) at the centre of the globe. */
const LAND_DOT = 1.2;
const LANE_DOT = 1.1;
/** Depth bands (cos of the angle from the view centre) and their opacity: faint near the limb. */
const LIMB_BANDS: ReadonlyArray<readonly [low: number, high: number, alpha: number]> = [
  [0, 0.15, 0.3],
  [0.15, 0.35, 0.6],
  [0.35, 1, 1],
];

interface Colours {
  dot: string;
  arc: string;
  air: string;
  airSolid: string;
  accent: string;
  port: string;
  shipHalo: string;
  shipGlow: string;
  planeHalo: string;
  planeGlow: string;
  hubGlow: string;
}

interface Route {
  readonly lane: Lane;
  readonly from: LonLat;
  readonly to: LonLat;
  readonly lift: number;
  readonly path: readonly GlobePosition[];
}

/** Peak height as a share of the radius, longer lanes higher; planes fly well above ships. */
function laneLift(mode: Lane['mode'], angle: number): number {
  return mode === 'air' ? Math.min(0.16, 0.03 + 0.1 * angle) : Math.min(0.05, 0.01 + 0.03 * angle);
}

function buildRoutes(): Route[] {
  const routes: Route[] = [];
  for (const lane of LANES) {
    const from = portCoordinates(lane.from);
    const to = portCoordinates(lane.to);
    // An unknown code would leave a lane without a place to start: draw the others.
    if (!from || !to) continue;
    const angle = angularDistance(from, to);
    const lift = laneLift(lane.mode, angle);
    const points = Math.max(6, Math.ceil((angle * 180) / Math.PI / ARC_DOT_DEGREES) + 1);
    routes.push({ lane, from, to, lift, path: greatCircle(from, to, points, lift) });
  }
  return routes;
}

function readColours(el: HTMLElement): Colours {
  const style = getComputedStyle(el);
  const v = (name: string) => style.getPropertyValue(name).trim();
  return {
    dot: v('--globe-dot'),
    arc: v('--globe-arc'),
    air: v('--globe-air'),
    airSolid: v('--globe-air-solid'),
    accent: v('--accent'),
    port: v('--text-2'),
    shipHalo: v('--globe-ship-halo'),
    shipGlow: v('--globe-ship-glow'),
    planeHalo: v('--globe-plane-halo'),
    planeGlow: v('--globe-plane-glow'),
    hubGlow: v('--globe-hub-glow'),
  };
}

export interface GlobeHandle {
  stop(): void;
}

export function startGlobe(box: HTMLElement, canvas: HTMLCanvasElement, land: Float32Array): GlobeHandle {
  const context = canvas.getContext('2d');
  if (!context) return { stop: () => undefined };
  const ctx = context;
  const projected = new Float32Array((land.length / 2) * 3);
  const routes = buildRoutes();
  const hub = portCoordinates(HUB);
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  let colours = readColours(box);
  let size = 0;
  let radius = 0;
  let raf = 0;
  let last = 0;
  let elapsed = 0;
  let onScreen = false;
  let state: GlobeState = 'idle';

  const setState = (next: GlobeState) => {
    if (next === state) return;
    state = next;
    box.dataset.state = next;
  };

  function resize(): boolean {
    const css = canvas.clientWidth;
    if (css === 0) return false;
    const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
    const pixels = Math.round(css * dpr);
    if (canvas.width !== pixels) {
      canvas.width = pixels;
      canvas.height = pixels;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    size = css;
    radius = css / CANVAS_SCALE / 2;
    return true;
  }

  function dot(x: number, y: number, r: number) {
    ctx.moveTo(x + r, y);
    ctx.arc(x, y, r, 0, Math.PI * 2);
  }

  function marker(p: LonLat, altitude: number, view: GlobeView, air: boolean, alpha: number) {
    const s = orthographic(p, view, altitude);
    if (s.depth <= 0 || alpha <= 0) return;
    const c = size / 2;
    // Smaller than the 10 px hub, so a ship near Jebel Ali never reads as a second hub.
    const r = air ? 3 : 3.5;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = air ? colours.planeHalo : colours.shipHalo;
    ctx.beginPath();
    dot(c + s.x, c + s.y, r + 2.5);
    ctx.fill();
    ctx.shadowColor = air ? colours.planeGlow : colours.shipGlow;
    ctx.shadowBlur = air ? 9 : 10;
    ctx.fillStyle = air ? colours.airSolid : colours.accent;
    ctx.beginPath();
    dot(c + s.x, c + s.y, r);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }

  function draw(seconds: number, still: boolean) {
    const c = size / 2;
    const view: GlobeView = {
      lon: still ? STILL_LON : START_LON - (360 * seconds) / TURN_SECONDS,
      lat: TILT,
      radius,
    };
    ctx.clearRect(0, 0, size, size);

    // Land: one path per band, one fill each. Dots shrink and fade toward the limb, where the sphere turns
    // away and they would otherwise crowd into rings.
    projectInto(land, view, projected);
    ctx.fillStyle = colours.dot;
    for (const [low, high, alpha] of LIMB_BANDS) {
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      for (let i = 0; i < projected.length; i += 3) {
        const depth = projected[i + 2]!;
        if (depth <= low || depth > high) continue;
        dot(c + projected[i]!, c + projected[i + 1]!, LAND_DOT * (0.4 + 0.6 * depth));
      }
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Lanes: dotted great circles, raised, on the front hemisphere only (like the design, whose dots hide
    // their back faces): a lane leaving over the limb ends there instead of looping round the edge.
    for (const air of [false, true]) {
      ctx.fillStyle = air ? colours.air : colours.arc;
      for (const [low, high, alpha] of LIMB_BANDS) {
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        for (const route of routes) {
          if ((route.lane.mode === 'air') !== air) continue;
          for (const p of route.path) {
            const s = orthographic(p, view, BASE_ALTITUDE + p.altitude);
            if (s.depth > low && s.depth <= high) dot(c + s.x, c + s.y, LANE_DOT);
          }
        }
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;

    // Ports at the far ends of the lanes.
    ctx.fillStyle = colours.port;
    ctx.globalAlpha = 0.75;
    ctx.beginPath();
    for (const route of routes) {
      const end = route.lane.from === HUB ? route.to : route.from;
      const s = orthographic(end, view, 0.004);
      if (s.depth > 0) dot(c + s.x, c + s.y, 2.2);
    }
    ctx.fill();
    ctx.globalAlpha = 1;

    // The hub: a glowing dot and, while moving, a ring that grows and fades every 2.4 s.
    if (hub) {
      const s = orthographic(hub, view, 0.003);
      if (s.depth > 0) {
        const x = c + s.x;
        const y = c + s.y;
        if (!still) {
          const t = (seconds % HUB_PULSE_SECONDS) / HUB_PULSE_SECONDS;
          const eased = 1 - (1 - t) * (1 - t);
          ctx.globalAlpha = 0.9 * (1 - eased);
          ctx.strokeStyle = colours.accent;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(x, y, 14 * (0.4 + 1.2 * eased), 0, Math.PI * 2);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
        ctx.shadowColor = colours.hubGlow;
        ctx.shadowBlur = 18;
        ctx.fillStyle = colours.accent;
        ctx.beginPath();
        dot(x, y, 5);
        ctx.fill();
        ctx.shadowBlur = 0;
      }
    }

    // Ships and planes, fading in and out at the ends of their trip.
    if (!still)
      for (const route of routes) {
        const t = ((seconds + route.lane.offset) % route.lane.period) / route.lane.period;
        const alpha = Math.min(1, t / FADE, (1 - t) / FADE);
        const p = interpolate(route.from, route.to, t);
        marker(p, BASE_ALTITUDE + route.lift * Math.sin(Math.PI * t), view, route.lane.mode === 'air', alpha);
      }
  }

  function frame(now: number) {
    raf = requestAnimationFrame(frame);
    const dt = now - last;
    // 30 frames a second is smooth for a slow turn and halves the work on 60 and 120 Hz screens.
    if (dt < FRAME_MS - 1) return;
    last = now;
    // Long gaps (a busy main thread) do not make the globe jump.
    elapsed += Math.min(dt, 100) / 1000;
    draw(elapsed, false);
  }

  function stopLoop() {
    cancelAnimationFrame(raf);
    raf = 0;
  }

  function update() {
    if (!resize()) return;
    if (reducedMotion.matches) {
      stopLoop();
      draw(0, true);
      setState('still');
    } else if (onScreen && document.visibilityState === 'visible') {
      if (!raf) {
        last = performance.now();
        draw(elapsed, false);
        raf = requestAnimationFrame(frame);
      }
      setState('running');
    } else {
      stopLoop();
      setState('paused');
    }
  }

  const intersection = new IntersectionObserver((entries) => {
    onScreen = entries.some((entry) => entry.isIntersecting);
    update();
  });
  intersection.observe(box);

  const resizer = new ResizeObserver(() => {
    if (!resize()) return;
    if (state === 'still') draw(0, true);
    else if (state === 'paused') draw(elapsed, false);
  });
  resizer.observe(canvas);

  // The theme switch flips data-theme on <html>: read the tokens again.
  const theme = new MutationObserver(() => {
    colours = readColours(box);
    if (state === 'still') draw(0, true);
    else if (state === 'paused') draw(elapsed, false);
  });
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });

  document.addEventListener('visibilitychange', update);
  reducedMotion.addEventListener('change', update);

  return {
    stop() {
      stopLoop();
      intersection.disconnect();
      resizer.disconnect();
      theme.disconnect();
      document.removeEventListener('visibilitychange', update);
      reducedMotion.removeEventListener('change', update);
    },
  };
}
