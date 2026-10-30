'use client';

import { useLayoutEffect } from 'react';

/** A saved position only counts for the navigation it was saved for, not for a later visit. */
const FRESH_MS = 10_000;
const keyFor = (listId: string) => `marsa.listScroll.${listId}`;

// A list beside an open item (the inbox, the approval queue). Opening another item can mount a new list,
// which would start at its top. Keep the list where the person left it: remember its scroll (and the
// item opened) when a row is clicked, and put it back when that item's page mounts, before the browser
// paints. The entry is not deleted on use: React runs this effect twice in development, and the second
// run must restore too. Without a saved position, the open row is brought into view only when it is off
// screen.
export function ListScroll({ listId, rowSelector }: { listId: string; rowSelector: string }) {
  useLayoutEffect(() => {
    const list = document.getElementById(listId);
    if (!list) return;
    const saved = readSaved(listId);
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
        event.target instanceof Element ? event.target.closest<HTMLAnchorElement>(rowSelector) : null;
      if (row) keepListScroll(listId, row.href);
    };
    list.addEventListener('click', onClick);
    return () => list.removeEventListener('click', onClick);
  }, [listId, rowSelector]);
  return null;
}

/** Remember the list's scroll for a navigation to `href` that does not start with a row click (keys). */
export function keepListScroll(listId: string, href: string) {
  const list = document.getElementById(listId);
  if (!list) return;
  const url = new URL(href, location.href);
  try {
    sessionStorage.setItem(
      keyFor(listId),
      JSON.stringify({ href: url.pathname + url.search, top: list.scrollTop, at: Date.now() }),
    );
  } catch {
    // Storage can be blocked; the list then falls back to showing the open row.
  }
}

function readSaved(listId: string): { href: string; top: number; at: number } | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(keyFor(listId)) ?? 'null') as unknown;
    if (typeof v !== 'object' || v === null) return null;
    const { href, top, at } = v as Record<string, unknown>;
    return typeof href === 'string' && typeof top === 'number' && typeof at === 'number'
      ? { href, top, at }
      : null;
  } catch {
    return null;
  }
}
