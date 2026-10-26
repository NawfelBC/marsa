'use client';

import { useEffect } from 'react';

/** Registers the service worker (the installable app, M12) in production builds only. */
export function ServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // Not installable then; the app works the same.
    });
  }, []);
  return null;
}
