'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useTransition } from 'react';
import { clearPendingNavigation, pendingNavigation, startPendingNavigation } from './pending-navigation';

/**
 * The kit renders plain `<a>` links (packages/ui cannot import next/link). This turns clicks on internal
 * links into client-side navigation, so moving between app screens keeps the page and its state.
 * Modified clicks, new tabs, downloads, other origins and API routes keep the browser's behaviour.
 *
 * The navigation runs in a transition, so the tapped destination is known until its page is on screen
 * (pending-navigation.ts): the phone's tab bar lights the tab and draws the screen's outline at once.
 */
// Taps on the same link closer than this are one tap; later ones retry a navigation that seems stuck.
const DOUBLE_TAP_MS = 2_000;

export function LinkInterceptor() {
  const router = useRouter();
  const [navigating, startTransition] = useTransition();

  // The new page has rendered: nothing is pending.
  useEffect(() => {
    if (!navigating) clearPendingNavigation();
  }, [navigating]);
  // An error page outside the app's layout replaces this one: what was pending is over.
  useEffect(() => () => clearPendingNavigation(), []);

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest?.('a');
      if (!anchor || !anchor.href || anchor.target || anchor.hasAttribute('download')) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname.startsWith('/api/')) return;
      const samePage = url.pathname === window.location.pathname && url.search === window.location.search;
      if (samePage && url.hash) return;
      event.preventDefault();
      // A second tap on a screen still on its way (a double tap) asks the server for it only once.
      const pending = pendingNavigation();
      if (
        pending &&
        pending.pathname === url.pathname &&
        pending.search === url.search &&
        performance.now() - pending.at < DOUBLE_TAP_MS
      )
        return;
      // Reloading the page already on screen draws no outline over it.
      if (samePage) clearPendingNavigation();
      else startPendingNavigation(url.pathname, url.search);
      startTransition(() => router.push(`${url.pathname}${url.search}${url.hash}`));
    };
    // Back or forward overtakes a tap still on its way (the router shows that page instead).
    const onPopState = () => clearPendingNavigation();
    document.addEventListener('click', onClick);
    window.addEventListener('popstate', onPopState);
    return () => {
      document.removeEventListener('click', onClick);
      window.removeEventListener('popstate', onPopState);
    };
  }, [router]);
  return null;
}
