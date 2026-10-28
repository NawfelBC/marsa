'use client';

import { useEffect } from 'react';

/**
 * A one-letter shortcut to a page (Home's "Start reviewing", key R). Ignored while typing, while a dialog
 * or menu is open, with a modifier, and on phones (the button it belongs to is desktop only).
 */
export function KeyShortcut({ letter, href }: { letter: string; href: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== letter.toLowerCase()) return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.isComposing) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])'))
        return;
      if (document.querySelector('dialog[open], .menu-panel:not([hidden])')) return;
      if (window.matchMedia('(max-width: 767px)').matches) return;
      e.preventDefault();
      window.location.assign(href);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [letter, href]);
  return null;
}
