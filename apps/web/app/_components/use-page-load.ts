'use client';

import { useEffect } from 'react';

/**
 * A full page load of `target` once an action returns it. For actions that set or clear a cookie the next
 * page depends on (sign-in, "View as"): a server action's redirect makes Next.js fetch the target from
 * itself, and on Azure that fetch did not see the new cookie, so the browser showed the sign-in page (B96).
 * Returns whether the page is leaving, for the button's loading state.
 */
export function usePageLoad(target: string | undefined): boolean {
  useEffect(() => {
    if (target) window.location.assign(target);
  }, [target]);
  return Boolean(target);
}
