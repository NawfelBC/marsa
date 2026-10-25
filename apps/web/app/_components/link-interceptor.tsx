'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/**
 * The kit renders plain `<a>` links (packages/ui cannot import next/link). This turns clicks on internal
 * links into client-side navigation, so moving between app screens keeps the page and its state.
 * Modified clicks, new tabs, downloads, other origins and API routes keep the browser's behaviour.
 */
export function LinkInterceptor() {
  const router = useRouter();
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest?.('a');
      if (!anchor || !anchor.href || anchor.target || anchor.hasAttribute('download')) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname.startsWith('/api/')) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search && url.hash)
        return;
      event.preventDefault();
      router.push(`${url.pathname}${url.search}${url.hash}`);
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [router]);
  return null;
}
