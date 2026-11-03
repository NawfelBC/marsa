'use client';

import { useEffect, useState } from 'react';
import { usePendingNavigation } from './pending-navigation';

// A quick navigation shows nothing; one still on its way after this long draws the bar.
const SHOW_AFTER_MS = 150;

/**
 * Feedback for a click whose screen has not arrived yet (DECISIONS UI4): a thin bar along the top of the
 * window and the old page dimmed, so a click on a slow network visibly registered and nobody clicks
 * again. Screens draw their own frame, so a route `loading.tsx` would blank the sidebar instead.
 */
export function NavProgress() {
  const pending = usePendingNavigation();
  const since = pending?.since ?? null;
  // The tap (by its start time) whose delay has run out.
  const [shownFor, setShownFor] = useState<number | null>(null);
  useEffect(() => {
    if (since === null) return;
    const timer = window.setTimeout(() => setShownFor(since), SHOW_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [since]);
  const shown = since !== null && shownFor === since;
  useEffect(() => {
    document.documentElement.toggleAttribute('data-navigating', shown);
    return () => document.documentElement.removeAttribute('data-navigating');
  }, [shown]);
  return shown ? <div className="nav-progress" role="progressbar" aria-label="Opening the page" /> : null;
}
