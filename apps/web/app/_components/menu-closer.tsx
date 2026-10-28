'use client';

import { useEffect } from 'react';

// The phone menu is a <details> so it works without JavaScript; once hydrated, close it when a link inside
// it is tapped (anchor links scroll the page but leave the dropdown open otherwise) or on Escape.
export function MenuCloser() {
  useEffect(() => {
    const menu = document.querySelector<HTMLDetailsElement>('details.l-menu');
    if (!menu) return;
    const close = () => {
      menu.open = false;
    };
    const onClick = (e: MouseEvent) => {
      if ((e.target as Element).closest('a')) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    menu.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      menu.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, []);
  return null;
}
