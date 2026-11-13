'use client';

import type { CrewEvent } from '@marsa/core/live';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { LiveProvider, useCrewEvents } from './live';

// Lists that follow the crew's live stream (B280): Inbox, Quotes and Approvals re-read themselves on the
// server when something arrives or a crew member finishes, debounced, so a burst of emails is one
// refresh. Filters live in the URL, so a refresh keeps them; it waits while someone is typing.

const DEBOUNCE_MS = 1500;

/** The events that can change a list: a stored message, a task that finished or now waits on a person. */
function changesLists(e: CrewEvent): boolean {
  return (
    e.type === 'inbound' ||
    e.type === 'task.done' ||
    e.type === 'task.waiting_approval' ||
    e.type === 'task.failed' ||
    e.type === 'task.started'
  );
}

function isTyping(): boolean {
  const el = document.activeElement;
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
  if (el instanceof HTMLInputElement)
    return !['button', 'submit', 'checkbox', 'radio', 'reset'].includes(el.type);
  return el instanceof HTMLElement && el.isContentEditable;
}

function Refresher({ pin }: { pin: string | null }) {
  const router = useRouter();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const schedule = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(function run() {
      // A dialog open or a field in use: try again shortly instead of disturbing it.
      if (isTyping() || document.querySelector('dialog[open]')) {
        timer.current = setTimeout(run, DEBOUNCE_MS);
        return;
      }
      timer.current = null;
      // A page showing "the first item" (the approval queue) moves to that item's own address instead:
      // the refreshed list may put another first, and the open draft must never change under the cursor.
      // Desktop only: the phone's list has no open item.
      const desktop = window.matchMedia('(min-width: 768px)').matches;
      if (pin && desktop && `${window.location.pathname}${window.location.search}` !== pin)
        router.replace(pin, { scroll: false });
      else router.refresh();
    }, DEBOUNCE_MS);
  };
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  useCrewEvents((e) => {
    if (changesLists(e)) schedule();
  });
  return null;
}

/** Keeps the page's server-rendered lists in step with the stream (renders nothing). */
export function LiveRefresh({ after, pin = null }: { after: number; pin?: string | null }) {
  // The first id only: a refresh re-renders the page with a newer one, and the open stream already
  // carries everything after the first (re-opening it on every refresh would be wasteful).
  const [first] = useState(after);
  return (
    <LiveProvider after={first}>
      <Refresher pin={pin} />
    </LiveProvider>
  );
}
