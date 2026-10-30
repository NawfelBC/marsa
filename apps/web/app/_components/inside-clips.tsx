'use client';

import type { Theme } from '@marsa/core/enums';
import { useRef, useState, type KeyboardEvent } from 'react';
import { SiteClip } from './site-clip';

export type Clip = { name: string; title: string; caption: string; label: string };

/**
 * "Inside Marsa" (design/screens/Landing): three tabs over one clip. Without JavaScript the first clip
 * shows. The tabs follow the ARIA tabs pattern (arrow keys move between them).
 */
export function InsideClips({ clips, theme }: { clips: Clip[]; theme: Theme }) {
  const [on, setOn] = useState(0);
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  const move = (e: KeyboardEvent, i: number) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    const to =
      e.key === 'Home' ? 0 : e.key === 'End' ? clips.length - 1 : (i + step + clips.length) % clips.length;
    if (!step && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    setOn(to);
    tabs.current[to]?.focus();
  };
  const clip = clips[on] ?? clips[0];
  if (!clip) return null;
  return (
    <>
      <div role="tablist" aria-label="Clips" className="site-tabs">
        {clips.map((c, i) => (
          <button
            key={c.name}
            ref={(el) => {
              tabs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`tab-${c.name}`}
            aria-selected={i === on}
            aria-controls="clip-panel"
            tabIndex={i === on ? 0 : -1}
            className="site-tab"
            onClick={() => setOn(i)}
            onKeyDown={(e) => move(e, i)}
          >
            <b>{c.title}</b>
            <span>{c.caption}</span>
          </button>
        ))}
      </div>
      <div role="tabpanel" id="clip-panel" aria-labelledby={`tab-${clip.name}`} className="site-clip">
        <SiteClip key={clip.name} name={clip.name} label={clip.label} theme={theme} />
      </div>
    </>
  );
}
