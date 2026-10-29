'use client';

import { useEffect } from 'react';

// The phone menu is a <details> so it works without JavaScript; once hydrated, close it when a link inside
// it is tapped (anchor links scroll the page but leave the dropdown open otherwise), on a tap anywhere
// outside it, or on Escape (focus goes back to its button).
export function MenuCloser() {
  useEffect(() => {
    const menu = document.querySelector<HTMLDetailsElement>('details.site-menu');
    if (!menu) return;
    const onClick = (e: MouseEvent) => {
      if (!menu.open) return;
      const target = e.target as Element;
      if (!menu.contains(target) || target.closest('a')) menu.open = false;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !menu.open) return;
      menu.open = false;
      menu.querySelector('summary')?.focus();
    };
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, []);
  return null;
}
