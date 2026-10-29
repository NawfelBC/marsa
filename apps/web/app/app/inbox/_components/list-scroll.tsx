'use client';

import { useLayoutEffect } from 'react';

const KEY = 'marsa.inbox.listScroll';
/** A saved position only counts for the navigation it was saved for, not for a later visit. */
const FRESH_MS = 10_000;

// Opening a message can mount a new list, which would start at its top. Keep the list where the person
// left it: remember its scroll (and the message clicked) on a row click, and put it back when that
// message's page mounts, before the browser paints. The entry is not deleted on use: React runs this
// effect twice in development, and the second run must restore too. Without a saved position, the open
// message is brought into view only when it is off screen.
export function InboxListScroll({ listId }: { listId: string }) {
  useLayoutEffect(() => {
    const list = document.getElementById(listId);
    if (!list) return;
    const saved = readSaved();
    if (saved && saved.href === location.pathname + location.search && Date.now() - saved.at < FRESH_MS) {
      list.scrollTop = saved.top;
    } else {
      const row = list.querySelector<HTMLElement>('[aria-current="true"]');
      if (row) {
        const box = list.getBoundingClientRect();
        const r = row.getBoundingClientRect();
        if (r.top < box.top || r.bottom > box.bottom) list.scrollTop += r.top - box.top - box.height / 3;
      }
    }
    const onClick = (event: MouseEvent) => {
      const row =
        event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a.inb-row') : null;
      if (!row) return;
      const url = new URL(row.href);
      try {
        sessionStorage.setItem(
          KEY,
          JSON.stringify({ href: url.pathname + url.search, top: list.scrollTop, at: Date.now() }),
        );
      } catch {
        // Storage can be blocked; the list then falls back to showing the open message.
      }
    };
    list.addEventListener('click', onClick);
    return () => list.removeEventListener('click', onClick);
  }, [listId]);
  return null;
}

function readSaved(): { href: string; top: number; at: number } | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as unknown;
    if (typeof v !== 'object' || v === null) return null;
    const { href, top, at } = v as Record<string, unknown>;
    return typeof href === 'string' && typeof top === 'number' && typeof at === 'number'
      ? { href, top, at }
      : null;
  } catch {
    return null;
  }
}
