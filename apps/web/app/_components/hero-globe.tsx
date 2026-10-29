'use client';

import { useEffect, useRef } from 'react';

// The landing hero's turning globe (design/FEATURES-WOW.md §11). The box is sized by CSS (.site-globe),
// so nothing shifts when the canvas starts drawing. The drawing code and the land points load only after
// the page has loaded and the browser is idle: the hero text stays the LCP element and the globe never
// competes with it. data-state (idle, running, paused, still) tells tests what the loop is doing.

type Idle = (callback: () => void, options?: { timeout: number }) => number;

export function HeroGlobe() {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let cancelled = false;
    let stop: (() => void) | undefined;

    const start = async () => {
      const [{ startGlobe }, { LAND_POINTS }, { decodeLandPoints }] = await Promise.all([
        import('./globe/globe-engine'),
        import('./globe/land-points'),
        import('./globe/land-codec'),
      ]);
      if (cancelled || !box.current || !canvas.current) return;
      stop = startGlobe(box.current, canvas.current, decodeLandPoints(LAND_POINTS)).stop;
    };
    const whenIdle = () => {
      const idle = (window as Window & { requestIdleCallback?: Idle }).requestIdleCallback;
      if (idle) idle(() => void start(), { timeout: 1500 });
      else window.setTimeout(() => void start(), 200);
    };

    if (document.readyState === 'complete') whenIdle();
    else window.addEventListener('load', whenIdle, { once: true });
    return () => {
      cancelled = true;
      window.removeEventListener('load', whenIdle);
      stop?.();
    };
  }, []);

  return (
    <div ref={box} className="site-globe" data-state="idle" aria-hidden="true">
      <canvas ref={canvas} className="site-globe-canvas" />
    </div>
  );
}
