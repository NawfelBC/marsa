'use client';

import { useSyncExternalStore } from 'react';

/**
 * A screen the person tapped through to that has not rendered yet. LinkInterceptor sets it on the tap and
 * clears it once the new page is on screen, so the tab bar can answer the tap at once (NavTabBar).
 */
export interface PendingNavigation {
  pathname: string;
  search: string;
  /**
   * When the first of these unbroken taps happened (performance.now()). A second tap before the first
   * screen arrives keeps it, so a loading outline already drawn stays up instead of blinking.
   */
  since: number;
  /** When the latest of them happened. */
  at: number;
}

let current: PendingNavigation | null = null;
const listeners = new Set<() => void>();

function publish(next: PendingNavigation | null): void {
  if (current === next) return;
  current = next;
  for (const listener of listeners) listener();
}

export function startPendingNavigation(pathname: string, search: string): void {
  const now = performance.now();
  publish({ pathname, search, since: current?.since ?? now, at: now });
}

/** The tap still on its way, if any (read outside React, by the click handler). */
export function pendingNavigation(): PendingNavigation | null {
  return current;
}

export function clearPendingNavigation(): void {
  publish(null);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePendingNavigation(): PendingNavigation | null {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );
}
