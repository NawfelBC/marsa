'use client';

import { useEffect, useRef } from 'react';

/**
 * A short looping clip of the app on the landing page (e2e/site-clips.spec.ts records them). It loads
 * and plays only while on screen; with reduced motion it stays on its poster with the player's controls.
 */
export function SiteClip({ name, label }: { name: string; label: string }) {
  const ref = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    // The poster stays; the player's controls let the visitor start it.
    if (motion.matches) return;
    const seen = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) void video.play().catch(() => undefined);
        else video.pause();
      },
      { threshold: 0.35 },
    );
    seen.observe(video);
    return () => seen.disconnect();
  }, []);

  return (
    <video
      ref={ref}
      src={`/site/${name}.mp4`}
      poster={`/site/${name}.webp`}
      aria-label={label}
      width={1920}
      height={1080}
      // Always with controls: a looping clip must be pausable (WCAG 2.2.2).
      controls
      muted
      loop
      playsInline
      preload="none"
    />
  );
}
