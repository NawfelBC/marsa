'use client';

import type { Theme } from '@marsa/core/enums';
import { useTheme } from '@marsa/ui';
import { useEffect, useRef, useState } from 'react';

/**
 * A short looping clip of the app on the landing page (e2e/site-clips.spec.ts records one per theme). It
 * shows no player: it loads and plays only while on screen, and a click on it pauses or resumes it (a
 * looping clip must be pausable, WCAG 2.2.2). With reduced motion it stays on its poster until clicked.
 */
export function SiteClip({ name, label, theme }: { name: string; label: string; theme: Theme }) {
  const shown = useTheme(theme) ?? theme;
  const ref = useRef<HTMLVideoElement>(null);
  // The visitor paused it (or reduced motion holds it): scrolling back into view must not restart it.
  const held = useRef<boolean | null>(null);
  const [playing, setPlaying] = useState(false);
  const src = `/site/${name}-${shown}`;

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    held.current ??= window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const seen = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting && !held.current) void video.play().catch(() => undefined);
        else video.pause();
      },
      { threshold: 0.35 },
    );
    seen.observe(video);
    return () => seen.disconnect();
  }, [src]);

  const toggle = () => {
    const video = ref.current;
    if (!video) return;
    held.current = !video.paused;
    if (video.paused) void video.play().catch(() => undefined);
    else video.pause();
  };

  return (
    <>
      <video
        // A new theme is a new file: start it fresh rather than swap the source under a playing clip.
        key={src}
        ref={ref}
        src={`${src}.mp4`}
        poster={`${src}.webp`}
        aria-label={label}
        width={1920}
        height={1080}
        muted
        loop
        playsInline
        disablePictureInPicture
        preload="none"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
      />
      <button
        type="button"
        className="site-clip-toggle"
        aria-label={playing ? 'Pause the clip' : 'Play the clip'}
        onClick={toggle}
      />
    </>
  );
}
