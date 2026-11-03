'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

// The width from which a screen's desktop layout shows (the phone's breakpoint).
const DESKTOP = '(min-width: 768px)';

/**
 * A phone-only screen whose content the desktop shows inside another page (the Settings list, a
 * shipment's activity): on a desktop it opens that page instead, replacing this entry in the history so
 * Back does not return here (DECISIONS UI14, UI15). The phone keeps the screen.
 */
export function DesktopReplace({ href }: { href: string }) {
  const router = useRouter();
  useEffect(() => {
    if (window.matchMedia(DESKTOP).matches) router.replace(href);
  }, [router, href]);
  return null;
}
