'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

// The width from which the section list sits beside every Settings page (the phone's breakpoint).
const DESKTOP = '(min-width: 768px)';

/**
 * /app/settings is the phone's way into Settings: a list, because the phone hides the section list. A
 * desktop has the section list beside every page, so there it opens the first section instead, replacing
 * this entry in the history so Back does not return here (ui-audit UI14).
 */
export function DesktopOpensProfile() {
  const router = useRouter();
  useEffect(() => {
    if (window.matchMedia(DESKTOP).matches) router.replace('/app/settings/profile');
  }, [router]);
  return null;
}
