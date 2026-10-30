'use client';

import { useLayoutEffect, useRef, type ReactNode } from 'react';

const KEY = 'marsa.side.scroll';
/** A saved position only counts for the page load its click started, not for a later visit. */
const FRESH_MS = 10_000;

// The desktop sidebar. Its links load a whole new page, which would put a scrolled sidebar back at its
// top: remember its scroll on a link click and put it back on the next page before the browser paints.
// The entry is not deleted on use, because React runs this effect twice in development.
export function SidePanel({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const side = ref.current;
    if (!side) return;
    const saved = readSaved();
    if (saved && Date.now() - saved.at < FRESH_MS) side.scrollTop = saved.top;
    const onClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('a[href]')) return;
      try {
        sessionStorage.setItem(KEY, JSON.stringify({ top: side.scrollTop, at: Date.now() }));
      } catch {
        // Storage can be blocked; the sidebar then opens at its top.
      }
    };
    side.addEventListener('click', onClick);
    return () => side.removeEventListener('click', onClick);
  }, []);
  return (
    <aside ref={ref} className="side" aria-label="Sidebar">
      {children}
    </aside>
  );
}

function readSaved(): { top: number; at: number } | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as unknown;
    if (typeof v !== 'object' || v === null) return null;
    const { top, at } = v as Record<string, unknown>;
    return typeof top === 'number' && typeof at === 'number' ? { top, at } : null;
  } catch {
    return null;
  }
}
